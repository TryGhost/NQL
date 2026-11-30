const Promise = require('bluebird');

// Posts with every kind of key a filter can name: columns that can and can't be NULL, a
// one-to-one relation, a many-to-many relation with a column that can be NULL and a join table
// with its own column, and a relation shaped like Ghost's member custom field values, which has
// a row per field and is filtered with $elemMatch
const TABLES = [
    'post_fields',
    'posts_meta',
    'posts_tags',
    'tags',
    'posts'
];

module.exports.up = function (knex) {
    return Promise.resolve()
        .then(() => knex.schema.createTable('posts', (table) => {
            table.increments('id').primary();
            table.string('status', 50).notNullable();
            table.boolean('featured').notNullable();
            table.string('image', 191).nullable();
        }))
        .then(() => knex.schema.createTable('tags', (table) => {
            table.increments('id').primary();
            table.string('slug', 191).notNullable();
            table.string('visibility', 50).notNullable();
            table.string('description', 191).nullable();
        }))
        .then(() => knex.schema.createTable('posts_tags', (table) => {
            table.increments('id').primary();
            table.integer('post_id').unsigned().notNullable();
            table.integer('tag_id').unsigned().notNullable();
            table.integer('sort_order').notNullable();
        }))
        .then(() => knex.schema.createTable('posts_meta', (table) => {
            table.increments('id').primary();
            table.integer('post_id').unsigned().notNullable();
            table.string('meta_title', 191).nullable();
        }))
        .then(() => knex.schema.createTable('post_fields', (table) => {
            table.increments('id').primary();
            table.integer('post_id').unsigned().notNullable();
            table.string('field_key', 191).notNullable();
            table.string('value_text', 191).nullable();
        }));
};

module.exports.down = function (knex) {
    return Promise.each(TABLES, table => knex.schema.dropTableIfExists(table));
};

module.exports.tables = TABLES;
