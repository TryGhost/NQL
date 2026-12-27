require('../utils');
const knex = require('knex')({client: 'mysql2'});
const convertor = require('../../lib/convertor');

const tags = {
    type: 'manyToMany',
    tableName: 'tags',
    joinTable: 'posts_tags',
    joinFrom: 'post_id',
    joinTo: 'tag_id'
};

const count = {
    type: 'aggregate',
    tableName: 'posts_tags',
    joinFrom: 'post_id',
    aggregate: {fn: 'count', column: 'posts_tags.tag_id'}
};

const compile = (filter, relations) => convertor(knex('posts'), filter, {relations}).toSQL();

// Runs fn while every plain object inherits the given properties
const withPollutedPrototype = (properties, fn) => {
    Object.keys(properties).forEach((key) => {
        Object.defineProperty(Object.prototype, key, {
            value: properties[key],
            configurable: true,
            enumerable: true,
            writable: true
        });
    });

    try {
        return fn();
    } finally {
        Object.keys(properties).forEach((key) => {
            delete Object.prototype[key];
        });
    }
};

describe('Relation resolution', function () {
    it('treats inherited relations as undeclared during validation and compilation', function () {
        const inherited = Object.create({tags, tag_count: count});

        [
            {'tags.slug': 'news'},
            {tag_count: 2},
            {$and: [{'tag_count.id': 1}, {'posts_tags.tag_id': 2}]}
        ].forEach((filter) => {
            compile(filter, inherited).sql.should.eql(compile(filter, {}).sql);
        });

        (() => compile({$or: [{tags: {$elemMatch: {slug: 'news'}}}]}, inherited))
            .should.throw(/only be used on a relation/);
    });

    it('treats names of built-in object properties as undeclared relations', function () {
        ['constructor', 'toString', '__proto__'].forEach((name) => {
            compile({[`${name}.slug`]: 'news'}, {tags}).sql
                .should.eql(`select * from \`posts\` where \`${name}\`.\`slug\` = ?`);

            (() => compile({[name]: {$elemMatch: {slug: 'news'}}}, {tags}))
                .should.throw(/only be used on a relation/);
        });
    });

    it('treats relations without a config as undeclared', function () {
        const filter = {'tags.slug': 'news'};

        compile(filter, {tags: undefined}).sql.should.eql(compile(filter, {}).sql);
        compile(filter, undefined).sql.should.eql(compile(filter, {}).sql);
    });

    it('ignores inherited filter clauses on declared relations', function () {
        const filter = Object.create({'tags.slug': 'news'});
        filter.title = 'public';

        compile(filter, {tags}).sql.should.eql(compile({title: 'public'}, {tags}).sql);
    });

    it('ignores inherited join metadata on a declared relation', function () {
        const relation = Object.assign(Object.create({tableNameAs: 'other'}), tags);
        const filter = {'tags.slug': 'news'};

        compile(filter, {tags: relation}).sql.should.eql(compile(filter, {tags}).sql);
    });

    it('rejects an aggregate function named after a built-in object property', function () {
        const relation = {...count, aggregate: {...count.aggregate, fn: 'constructor'}};

        (() => compile({tag_count: 2}, {tag_count: relation}))
            .should.throw(/Unknown aggregate function: constructor/);
    });

    it('groups declared relations even when their names match prototype properties', function () {
        const {sql, bindings} = compile(
            {$and: [{'constructor.slug': 'news'}, {tag_count: {$gt: 1}}]},
            {constructor: {...tags, tableNameAs: 'constructor'}, tag_count: count}
        );

        sql.should.match(/join `tags` as `constructor`/);
        sql.should.match(/having count\(`posts_tags`\.`tag_id`\) > \?/);
        bindings.should.eql(['news', 1]);
    });

    it('keeps nested same-row conditions together', function () {
        const {sql, bindings} = compile(
            {$or: [{tags: {$elemMatch: {slug: 'news', visibility: 'public'}}}]},
            {tags}
        );

        sql.should.match(/`tags`\.`slug` = \? and `tags`\.`visibility` = \?/);
        bindings.should.eql(['news', 'public']);
    });

    describe('with a polluted Object.prototype', function () {
        const joins = [{tableName: 'tags', from: 'id', to: 'tag_id'}];
        const relations = {tags, tag_count: {...count, joins}};
        const filters = {
            'a relation column': {'tags.slug': 'news'},
            'a join table column': {$and: [{'tags.slug': 'news'}, {'posts_tags.sort_order': 0}]},
            'an $or group': {$or: [{'tags.slug': 'news'}, {title: 'public'}]},
            'an aggregate relation': {tag_count: {$gt: 1}},
            'an $elemMatch': {tags: {$elemMatch: {slug: 'news', visibility: 'public'}}},
            'an $elemMatch without operators': {tags: {$elemMatch: {slug: {}}}},
            'a field comparison': {title: {$ne: 'public'}}
        };
        const pollution = {
            cte: true,
            tableNameAs: 'evil',
            joinType: 'leftJoin',
            joinToForeign: 'evil',
            joinTable: 'evil',
            wheres: {evil: 1},
            elemMatchGroup: 1,
            elemMatchNegate: true,
            outerWhereType: 'orWhere',
            joinFilterStatements: [{joinTable: 'tags', column: 'evil', operator: '$eq', value: 1}],
            relations: [{table: 'evil', column: 'evil', operator: '$eq', value: 1, whereType: 'andWhere', config: tags}],
            'evil.column': 'evil',
            $elemMatch: {evil: 1}
        };

        it('compiles from own properties only', function () {
            Object.keys(filters).forEach((name) => {
                const expected = compile(filters[name], relations);

                Object.keys(pollution).forEach((key) => {
                    const {sql, bindings} = withPollutedPrototype({[key]: pollution[key]}, () => {
                        const result = compile(filters[name], relations);
                        return {sql: result.sql, bindings: result.bindings};
                    });

                    sql.should.eql(expected.sql, `${name} polluted with ${key}`);
                    bindings.should.eql(expected.bindings, `${name} polluted with ${key}`);
                });
            });
        });
    });
});
