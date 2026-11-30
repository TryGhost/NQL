const utils = require('../utils');
const knex = utils.db.client;
const convertor = require('../../lib/convertor');

// The posts (./negation/fixtures/base.json):
//   id  status     image  tags            meta_title   fields
//   1   published  a.jpg  news, tech      one          company ghost, city berlin
//   2   published  -      tech            (row, none)  company acme
//   3   published  -      -               -            -
//   4   draft      b.jpg  hidden, news    four         company (row, none)
//   5   published  a.jpg  hidden          -            company ghost
//   6   published  c.jpg  life, news      (row, none)  city paris
//   7   draft      -      -               seven        -
// Only news has a description that contains "news"; tech and life have none.
const relations = {
    tags: {
        tableName: 'tags',
        type: 'manyToMany',
        joinTable: 'posts_tags',
        joinFrom: 'post_id',
        joinTo: 'tag_id'
    },
    posts_meta: {
        tableName: 'posts_meta',
        type: 'oneToOne',
        joinFrom: 'post_id'
    },
    fields: {
        tableName: 'post_fields',
        tableNameAs: 'fields',
        type: 'oneToOne',
        joinFrom: 'post_id'
    }
};

const postIds = mongoJSON => convertor(knex('posts'), mongoJSON, {relations})
    .select('posts.id')
    .orderBy('posts.id')
    .then(rows => rows.map(row => row.id));

describe('Negations', function () {
    before(utils.db.setup('negation'));
    after(utils.db.teardown('negation'));

    describe('on a column, keep the rows with no value', function () {
        it('is not: image:-\'a.jpg\'', async function () {
            (await postIds({image: {$ne: 'a.jpg'}})).should.eql([2, 3, 4, 6, 7]);
        });

        it('is none of: image:-[\'a.jpg\',\'b.jpg\']', async function () {
            (await postIds({image: {$nin: ['a.jpg', 'b.jpg']}})).should.eql([2, 3, 6, 7]);
        });

        it('does not contain: image:-~\'a\'', async function () {
            (await postIds({image: {$not: /a/i}})).should.eql([2, 3, 4, 6, 7]);
        });

        it('does not start with: image:-~^\'a\'', async function () {
            (await postIds({image: {$not: /^a/i}})).should.eql([2, 3, 4, 6, 7]);
        });

        it('does not end with: image:-~$\'jpg\'', async function () {
            (await postIds({image: {$not: /jpg$/i}})).should.eql([2, 3, 7]);
        });

        it('selects the same rows as the negated group: -(image:\'a.jpg\')', async function () {
            (await postIds({$nor: [{image: 'a.jpg'}]})).should.eql([2, 3, 4, 6, 7]);
        });

        it('after another condition in an AND: status:draft+image:-\'b.jpg\'', async function () {
            (await postIds({$and: [{status: 'draft'}, {image: {$ne: 'b.jpg'}}]})).should.eql([7]);
        });

        it('inside an OR: status:draft,image:-~$\'jpg\'', async function () {
            (await postIds({$or: [{status: 'draft'}, {image: {$not: /jpg$/i}}]})).should.eql([2, 3, 4, 7]);
        });

        it('negated again in a group: -(image:-\'a.jpg\')', async function () {
            (await postIds({$nor: [{image: {$ne: 'a.jpg'}}]})).should.eql([1, 5]);
        });
    });

    describe('on a column, a negation that names null', function () {
        it('is not empty: image:-null', async function () {
            (await postIds({image: {$ne: null}})).should.eql([1, 4, 5, 6]);
        });
    });

    describe('on a relation, select what they did before', function () {
        it('is not, many-to-many: tags.slug:-news', async function () {
            (await postIds({'tags.slug': {$ne: 'news'}})).should.eql([2, 3, 5, 7]);
        });

        it('is none of, many-to-many: tags.slug:-[news,tech]', async function () {
            (await postIds({'tags.slug': {$nin: ['news', 'tech']}})).should.eql([3, 5, 7]);
        });

        it('is not, one-to-one: posts_meta.meta_title:-one', async function () {
            (await postIds({'posts_meta.meta_title': {$ne: 'one'}})).should.eql([2, 3, 4, 5, 6, 7]);
        });

        it('does not contain, on each related row: tags.description:-~\'news\'', async function () {
            // Posts with a tag whose description doesn't contain "news"
            (await postIds({'tags.description': {$not: /news/i}})).should.eql([4, 5]);
        });
    });

    // Ghost's member custom field filters are written as $elemMatch, with "is set" and
    // "is not set" of their own, so the conditions in one are read literally on each row
    describe('in an $elemMatch, select what they did before', function () {
        it('is not, on one row', async function () {
            (await postIds({fields: {$elemMatch: {field_key: 'company', value_text: {$ne: 'ghost'}}}})).should.eql([2]);
        });

        it('is none of, on one row', async function () {
            (await postIds({fields: {$elemMatch: {field_key: 'company', value_text: {$nin: ['ghost']}}}})).should.eql([2]);
        });

        it('does not contain, on one row', async function () {
            (await postIds({fields: {$elemMatch: {field_key: 'company', value_text: {$not: /gh/i}}}})).should.eql([2]);
        });

        it('is set', async function () {
            (await postIds({fields: {$elemMatch: {field_key: 'company'}}})).should.eql([1, 2, 4, 5]);
        });

        it('is not set', async function () {
            (await postIds({fields: {$not: {$elemMatch: {field_key: 'company'}}}})).should.eql([3, 6, 7]);
        });

        it('is not, as Ghost writes it', async function () {
            (await postIds({fields: {$not: {$elemMatch: {field_key: 'company', value_text: 'ghost'}}}})).should.eql([2, 3, 4, 6, 7]);
        });

        it('is none of, as Ghost writes it', async function () {
            (await postIds({
                $and: [
                    {fields: {$elemMatch: {field_key: 'company'}}},
                    {fields: {$not: {$elemMatch: {field_key: 'company', value_text: {$in: ['ghost']}}}}}
                ]
            })).should.eql([2, 4]);
        });
    });
});
