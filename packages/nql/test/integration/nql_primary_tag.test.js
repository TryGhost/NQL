const utils = require('../utils');
const nql = require('../../lib/nql');
const fixtures = require('./posts/fixtures/base.json');

const knex = utils.db.client;

// Ghost's post filter relations and expansions. primary_tag and primary_author each stand for
// the slug of a post's first tag or author, when that one is public.
const sqlOptions = {
    relations: {
        tags: {
            tableName: 'tags',
            type: 'manyToMany',
            joinTable: 'posts_tags',
            joinFrom: 'post_id',
            joinTo: 'tag_id'
        },
        authors: {
            tableName: 'users',
            tableNameAs: 'authors',
            type: 'manyToMany',
            joinTable: 'posts_authors',
            joinFrom: 'post_id',
            joinTo: 'author_id'
        }
    },
    expansions: [
        {key: 'primary_tag', replacement: 'tags.slug', expansion: 'posts_tags.sort_order:0+tags.visibility:public'},
        {key: 'primary_author', replacement: 'authors.slug', expansion: 'posts_authors.sort_order:0+authors.visibility:public'},
        {key: 'authors', replacement: 'authors.slug'},
        {key: 'author', replacement: 'authors.slug'},
        {key: 'tag', replacement: 'tags.slug'},
        {key: 'tags', replacement: 'tags.slug'}
    ]
};

// The expansions Ghost's routes.yaml matching uses on a post, which carries its primary tag and
// author as objects
const memoryOptions = {
    expansions: [
        {key: 'author', replacement: 'authors.slug'},
        {key: 'tags', replacement: 'tags.slug'},
        {key: 'tag', replacement: 'tags.slug'},
        {key: 'authors', replacement: 'authors.slug'},
        {key: 'primary_tag', replacement: 'primary_tag.slug'},
        {key: 'primary_author', replacement: 'primary_author.slug'}
    ]
};

const related = (links, rows, postId) => links
    .filter(link => link.post_id === postId)
    .sort((a, b) => a.sort_order - b.sort_order)
    .map(link => rows.find(row => row.id === (link.tag_id || link.author_id)))
    .map(({slug, visibility}) => ({slug, visibility}));

// Each post as Ghost's URL service matches it: the primary tag is the first tag if it is public,
// and the primary author is the first author
const posts = fixtures.posts.map((post) => {
    const tags = related(fixtures.posts_tags, fixtures.tags, post.id);
    const authors = related(fixtures.posts_authors, fixtures.users, post.id);

    return {
        ...post,
        tags,
        authors,
        primary_tag: tags[0] && tags[0].visibility === 'public' ? tags[0] : null,
        primary_author: authors[0] || null
    };
});

// The posts (./posts/fixtures/base.json):
//   id  status     featured  tags (in order)  primary tag  authors (in order)  primary author
//   1   published  yes       news, tech       news         joe, sam            joe
//   2   published  no        tech             tech         sam                 sam
//   3   published  yes       -                -            joe                 joe
//   4   draft      no        hidden, news     -            kim, joe            kim
//   5   published  yes       hidden           -            sam                 sam
//   6   published  no        life, news       life         joe                 joe
//   7   draft      yes       -                -            kim                 kim
// hidden is an internal tag, so a post whose first tag is hidden has no primary tag.
const selectedFromDatabase = (filter, options = {}) => nql(filter, {...sqlOptions, ...options})
    .querySQL(knex('posts'))
    .select('posts.id')
    .orderBy('posts.id')
    .then(rows => rows.map(row => row.id));

const matchedInMemory = (filter, options = {}) => {
    const query = nql(filter, {...memoryOptions, ...options});
    return posts.filter(post => query.queryJSON(post)).map(post => post.id);
};

const selects = async (filter, ids, options) => {
    (await selectedFromDatabase(filter, options)).should.eql(ids);
    matchedInMemory(filter, options).should.eql(ids);
};

describe('Negating a key that stands for several conditions', function () {
    before(utils.db.setup('posts'));
    after(utils.db.teardown('posts'));

    it('primary_tag:-news selects every post whose primary tag isn\'t news, including posts with none', async function () {
        await selects('primary_tag:-news', [2, 3, 4, 5, 6, 7]);
    });

    it('selects what the negated group selects', async function () {
        await selects('-(primary_tag:news)', [2, 3, 4, 5, 6, 7]);
    });

    it('is none of: primary_tag:-[news,tech]', async function () {
        await selects('primary_tag:-[news,tech]', [3, 4, 5, 6, 7]);
    });

    it('does not contain: primary_tag:-~\'ne\'', async function () {
        await selects('primary_tag:-~\'ne\'', [2, 3, 4, 5, 6, 7]);
    });

    it('several negations: primary_tag:-news+primary_tag:-tech', async function () {
        await selects('primary_tag:-news+primary_tag:-tech', [3, 4, 5, 6, 7]);
    });

    it('keeps a condition beside several negations: primary_tag:-news+primary_tag:-tech+featured:true', async function () {
        await selects('primary_tag:-news+primary_tag:-tech+featured:true', [3, 5, 7]);
    });

    it('keeps a condition beside several negations under an enforced filter, as the Content API applies one', async function () {
        await selects('primary_tag:-news+primary_tag:-tech+featured:true', [3, 5], {overrides: 'status:published'});
    });

    it('inside an OR: status:draft,primary_tag:-tech', async function () {
        await selects('status:draft,primary_tag:-tech', [1, 3, 4, 5, 6, 7]);
    });

    it('primary_author, several negations beside a condition: primary_author:-joe+primary_author:-sam+featured:true', async function () {
        await selects('primary_author:-joe+primary_author:-sam+featured:true', [7]);
    });

    it('primary_author, is none of: primary_author:-[joe,sam]', async function () {
        await selects('primary_author:-[joe,sam]', [4, 7]);
    });

    it('a positive primary tag selects what it did', async function () {
        await selects('primary_tag:news', [1]);
        await selects('primary_tag:[news,tech]', [1, 2]);
    });

    it('a negation that also says there is a primary tag selects what it did', async function () {
        await selects('primary_tag:-null+primary_tag:-tech', [1, 6]);
    });

    it('keeps a condition beside a negation that also says there is a primary tag', async function () {
        await selects('primary_tag:-null+primary_tag:-tech+featured:false', [6]);
    });

    it('negated again in a group: -(primary_tag:-news)', async function () {
        await selects('-(primary_tag:-news)', [1]);
    });

    it('beside a condition on the same relation: primary_tag:-news+tag:news', async function () {
        await selects('primary_tag:-news+tag:news', [4, 6]);
    });

    it('several negations of a key that only renames a relation keep a condition beside them', async function () {
        await selects('tag:-news+tag:-tech+featured:true', [3, 5, 7]);
    });

    it('several negations of a key that only renames a relation keep a join table condition beside them', async function () {
        // A post's first tag isn't news or tech, or it has none. A join table key has no form
        // on a post object, so this is only compared in the database
        (await selectedFromDatabase('tag:-news+tag:-tech+posts_tags.sort_order:0')).should.eql([3, 4, 5, 6, 7]);
    });
});
