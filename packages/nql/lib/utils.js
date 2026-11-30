/**
 * Utility functions for working with MongoDB queries and expansions.
 * @module utils
 */

const mongoUtils = require('@tryghost/mongo-utils');
const nqlLang = require('@tryghost/nql-lang');
const _ = require('lodash');

/**
 * Parses the expansions object and converts the expansion strings into parsed NQL expressions.
 * @param {Object} expansions - The expansions object.
 * @returns {Object[]} - The parsed expansions.
 */
const parseExpansions = (expansions) => {
    if (!expansions || Object.keys(expansions).length === 0) {
        return expansions;
    }

    return expansions.map((expansion) => {
        const parsed = Object.assign({}, expansion);

        if (parsed.expansion) {
            parsed.expansion = nqlLang.parse(expansion.expansion);
        }

        return parsed;
    });
};

/**
 * The statement a negation denies, when the negation is the complement of a statement: one
 * value, several values with no null among them, or a pattern. A negation that names null also
 * says the key has a value, so it isn't one.
 *
 * @param {*} value - The value of a statement on a key.
 * @returns {*} - The statement it denies, or undefined.
 */
const deniedStatement = (value) => {
    if (!_.isPlainObject(value) || Object.keys(value).length !== 1) {
        return undefined;
    }

    const [[op, operand]] = Object.entries(value);

    if (op === '$ne' && operand !== null) {
        return operand;
    }

    if (op === '$nin' && !_.castArray(operand).includes(null)) {
        return {$in: operand};
    }

    if (op === '$not') {
        return {$regex: operand};
    }

    return undefined;
};

/**
 * Expands the filters in the given MongoDB query using the provided expansions.
 *
 * A key whose expansion adds conditions, such as `primary_tag`, which stands for the slug of a
 * post's first tag when that tag is public, is one key: its negation selects every row its
 * positive form doesn't. Expanded in place, `primary_tag:-blog` would negate the slug alone and
 * keep the other conditions, leaving out the posts with no public first tag. So such a
 * negation is expanded as the negated group of what it denies, `-(primary_tag:blog)`.
 *
 * @param {Object} mongoJSON - The MongoDB query object.
 * @param {Object[]} expansions - The parsed expansions.
 * @returns {Object} - The expanded MongoDB query object.
 */
const expandFilters = (mongoJSON, expansions) => {
    const parsedExpansions = parseExpansions(expansions);
    const keysWithConditions = _.filter(parsedExpansions, 'expansion').map(expansion => expansion.key);

    const negationsAsGroups = mongoUtils.mapQuery(mongoJSON, (value, key) => {
        const denied = keysWithConditions.includes(key) ? deniedStatement(value) : undefined;

        return denied === undefined ? {[key]: value} : {$nor: [{[key]: denied}]};
    });

    return mongoUtils.expandFilters(negationsAsGroups, parsedExpansions);
};

/**
 * Combines multiple '$ne' filters of the same type within an '$and' operator into a single '$nin' filter.
 * Can handle nested '$and' operators.
 *
 * @param {Object} mongoJSON - The MongoDB query object.
 * @returns {Object} - The modified MongoDB query object.
 */
const combineNeFilters = (mongoJSON) => {
    // Early return if there is no '$and' or no '$ne' filters to process
    if (!mongoJSON.$and || !mongoUtils.findStatement(mongoJSON, '$ne')) {
        return mongoJSON;
    }

    const andFilters = mongoJSON.$and;

    // Extract all filters containing '$ne' and group them by their keys
    const neFilters = andFilters.filter(filter => mongoUtils.findStatement(filter, '$ne'));
    const neGroups = _.groupBy(neFilters, filter => Object.keys(filter)[0]);

    // Filter for keys that have multiple '$ne' filters
    const neKeysWithMultipleFilters = Object.keys(neGroups).filter(key => neGroups[key].length > 1);
    let combined = false;

    // Process each key with multiple '$ne' filters
    neKeysWithMultipleFilters.forEach((key) => {
        const neValues = neGroups[key].map(filter => filter[key].$ne).filter(value => value !== undefined);

        // If no valid '$ne' values, skip this group
        if (neValues.length === 0) {
            return;
        }

        // Replace multiple '$ne' with a single '$nin' where the first of them was, so it stays in
        // the '$and' with the filters beside it, and remove the others
        const [first, ...others] = neGroups[key];

        andFilters[andFilters.indexOf(first)] = {[key]: {$nin: neValues}};
        others.forEach((filter) => {
            andFilters.splice(andFilters.indexOf(filter), 1);
        });
        combined = true;
    });

    // Recursively process nested '$and' filters
    mongoJSON.$and = andFilters.map(combineNeFilters);

    // An '$and' that combining left with one filter is that filter
    if (combined && mongoJSON.$and.length === 1 && Object.keys(mongoJSON).length === 1) {
        return mongoJSON.$and[0];
    }

    return mongoJSON;
};

const isOp = key => key.charAt(0) === '$';

/**
 * Expands the `$all` operator into an `$and` of equality clauses.
 *
 * `field:[a+b]` parses to `{field: {$all: [a, b]}}`. There is no native `$all`
 * in the SQL/mingo layers, but "match every value" is exactly an `$and` of
 * single-value equality clauses on the same field — which mongo-knex already
 * turns into a separate subquery per value for many-to-many relations (has ALL),
 * and which mingo matches against array fields the same way. Rewriting here lets
 * both query paths reuse that proven behaviour without special-casing `$all`.
 *
 * @param {*} node - A MongoDB query node (object, array or primitive).
 * @returns {*} - The node with any `$all` operators expanded.
 */
const expandAllFilters = (node) => {
    if (_.isArray(node)) {
        return node.map(expandAllFilters);
    }

    if (!_.isPlainObject(node)) {
        return node;
    }

    const keys = Object.keys(node);

    // CASE: a lone `{field: {$all: [...]}}` becomes `{$and: [{field: a}, ...]}`
    if (keys.length === 1) {
        const key = keys[0];
        const value = node[key];

        if (!isOp(key)
            && _.isPlainObject(value)
            && Object.keys(value).length === 1
            && _.isArray(value.$all)
        ) {
            return {$and: value.$all.map(item => ({[key]: item}))};
        }
    }

    // Otherwise recurse so nested `$all` (e.g. inside `$and`/`$or`) is expanded too
    return _.mapValues(node, expandAllFilters);
};

module.exports = {
    mergeFilters: mongoUtils.mergeFilters,
    parseExpansions: parseExpansions,
    expandFilters: expandFilters,
    combineNeFilters: combineNeFilters,
    expandAllFilters: expandAllFilters
};
