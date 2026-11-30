const Promise = require('bluebird');

// Posts with their tags and authors, as Ghost stores them: each relation through a join table
// that orders a post's tags and authors, so the first one is its primary tag or author
const TABLES = [
    'posts_authors',
    'users',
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
        }))
        .then(() => knex.schema.createTable('tags', (table) => {
            table.increments('id').primary();
            table.string('slug', 191).notNullable();
            table.string('visibility', 50).notNullable();
        }))
        .then(() => knex.schema.createTable('posts_tags', (table) => {
            table.increments('id').primary();
            table.integer('post_id').unsigned().notNullable();
            table.integer('tag_id').unsigned().notNullable();
            table.integer('sort_order').notNullable();
        }))
        .then(() => knex.schema.createTable('users', (table) => {
            table.increments('id').primary();
            table.string('slug', 191).notNullable();
            table.string('visibility', 50).notNullable();
        }))
        .then(() => knex.schema.createTable('posts_authors', (table) => {
            table.increments('id').primary();
            table.integer('post_id').unsigned().notNullable();
            table.integer('author_id').unsigned().notNullable();
            table.integer('sort_order').notNullable();
        }));
};

module.exports.down = function (knex) {
    return Promise.each(TABLES, table => knex.schema.dropTableIfExists(table));
};

module.exports.tables = TABLES;
