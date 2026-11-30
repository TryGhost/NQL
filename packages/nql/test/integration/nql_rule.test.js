const utils = require('../utils');
const nql = require('../../lib/nql');
const mongoKnex = require('@tryghost/mongo-knex');
const fixtures = require('./rule/fixtures/base.json');

const knex = utils.db.client;

/*
 * What a filter means, whatever kind of key it names.
 *
 * Every key names the set of values a row has for it, and NULL is never a value. A column or a
 * one-to-one relation has no value or one; a to-many relation has one value per related row
 * whose column isn't NULL; an aggregate always has exactly one number. Every negation selects
 * exactly the rows its positive form doesn't.
 *
 *   k:v        v is one of k's values          k:-v        v is not one of them
 *   k:null     k has no value                  k:-null     k has a value
 *   k:[a,b]    k:a,k:b                         k:-[a,b]    k:-a+k:-b
 *   k:[null,a] k:null,k:a                      k:-[null,a] k:-null+k:-a
 *   k:>v, k:~v some value matches              k:-~v       no value matches
 *
 * A condition on a join table's column on its own is a condition on its relation like any other.
 * Beside a condition on that relation in one `+` group, it picks which related rows the condition
 * reads, and is checked on each of them. A key that stands for several conditions, such as
 * primary_tag, is one key: its negation is the complement of its positive form. Conditions on
 * different columns of one relation in one `+` group read the same related row, as before. An
 * $elemMatch applies all its conditions to one related row, read literally.
 *
 * Each case lists the posts the rule selects. Where the code selects other posts today, `today`
 * records what it selects, so this file passes and a change that fixes a case has to remove the
 * entry. `memoryToday` does the same for matching JSON objects in memory.
 *
 * The posts (./rule/fixtures/base.json):
 *   id  status     featured  image  tags (in order)  meta_title  fields
 *   1   published  yes       a.jpg  news, tech       one         company ghost, city berlin
 *   2   published  no        -      tech             (row, none) company acme
 *   3   published  yes       -      -                -           -
 *   4   draft      no        b.jpg  hidden, news     four        company (row, none)
 *   5   published  yes       a.jpg  hidden           -           company ghost
 *   6   published  no        c.jpg  life, news       (row, none) city paris
 *   7   draft      yes       -      -                seven       -
 * Tags: news (public, "about news"), tech (public, no description), hidden (internal,
 * "staff only"), life (public, no description). A post's primary tag is its first tag when that
 * tag is public: 1 news, 2 tech, 6 life.
 */

const ALL = fixtures.posts.map(post => post.id);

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
    tag_count: {
        type: 'aggregate',
        aggregate: {fn: 'countDistinct', column: 'posts_tags.tag_id'},
        tableName: 'posts_tags',
        joinFrom: 'post_id'
    },
    // Shaped like Ghost's member custom field values: a row per field, filtered with $elemMatch
    fields: {
        tableName: 'post_fields',
        tableNameAs: 'fields',
        type: 'oneToOne',
        joinFrom: 'post_id'
    }
};

// Ghost's post expansions, and the ones its routes.yaml matching uses on a post object
const sqlOptions = {
    relations,
    expansions: [
        {key: 'tag', replacement: 'tags.slug'},
        {key: 'primary_tag', replacement: 'tags.slug', expansion: 'posts_tags.sort_order:0+tags.visibility:public'}
    ]
};
const memoryOptions = {
    expansions: [
        {key: 'tag', replacement: 'tags.slug'},
        {key: 'primary_tag', replacement: 'primary_tag.slug'}
    ]
};

// Each post as Ghost's API returns it, with an empty relation as [] or null
const documents = fixtures.posts.map((post) => {
    const tags = fixtures.posts_tags
        .filter(link => link.post_id === post.id)
        .sort((a, b) => a.sort_order - b.sort_order)
        .map(link => fixtures.tags.find(tag => tag.id === link.tag_id))
        .map(({slug, visibility, description}) => ({slug, visibility, description}));
    const meta = fixtures.posts_meta.find(row => row.post_id === post.id);

    return {
        ...post,
        tags,
        primary_tag: tags[0] && tags[0].visibility === 'public' ? tags[0] : null,
        posts_meta: meta ? {meta_title: meta.meta_title} : null
    };
});

const ERROR = 'error';

const query = filter => (typeof filter === 'string'
    ? qb => nql(filter, sqlOptions).querySQL(qb)
    : qb => mongoKnex(qb, filter, {relations}));

const select = build => build(knex('posts')).select('posts.id').orderBy('posts.id');

const rowsOf = async (build) => {
    try {
        return (await select(build)).map(row => row.id);
    } catch (err) {
        return ERROR;
    }
};

const selectedRows = filter => rowsOf(query(filter));

// The rows of a query that was rendered to SQL once before it runs
const selectedRowsAfterRendering = filter => rowsOf((qb) => {
    const built = query(filter)(qb);
    built.toQuery();
    return built;
});

const matchedInMemory = (filter) => {
    try {
        const compiled = nql(filter, memoryOptions);
        return documents.filter(doc => compiled.queryJSON(doc)).map(doc => doc.id);
    } catch (err) {
        return ERROR;
    }
};

const label = filter => (typeof filter === 'string' ? filter : JSON.stringify(filter));

/*
 * kind: the kind of key the case is about
 * filter: NQL text, or Mongo JSON for $elemMatch, which only Ghost's own code writes
 * rows: the posts the rule selects, or ERROR when the filter is rejected
 * today: the posts the code selects today, when that is not what the rule selects
 * memory: false for keys with no form on a JSON object (join table columns, aggregates,
 *   relations filtered with $elemMatch)
 * memoryToday: what matching JSON objects selects today, when that is not what the rule selects
 */
const cases = [
    // A column that can be NULL
    {kind: 'column', filter: 'image:\'a.jpg\'', rows: [1, 5]},
    {kind: 'column', filter: 'image:-\'a.jpg\'', rows: [2, 3, 4, 6, 7], today: [4, 6]},
    {kind: 'column', filter: '-(image:\'a.jpg\')', rows: [2, 3, 4, 6, 7]},
    {kind: 'column', filter: 'image:null', rows: [2, 3, 7]},
    {kind: 'column', filter: 'image:-null', rows: [1, 4, 5, 6]},
    {kind: 'column', filter: '-(image:null)', rows: [1, 4, 5, 6]},
    {kind: 'column', filter: 'image:[\'a.jpg\',\'b.jpg\']', rows: [1, 4, 5]},
    {kind: 'column', filter: 'image:-[\'a.jpg\',\'b.jpg\']', rows: [2, 3, 6, 7], today: [6]},
    {kind: 'column', filter: 'image:[null,\'a.jpg\']', rows: [1, 2, 3, 5, 7], today: [1, 5]},
    {kind: 'column', filter: 'image:-[null,\'a.jpg\']', rows: [4, 6], today: []},
    {kind: 'column', filter: '-(image:[null,\'a.jpg\'])', rows: [4, 6], today: [2, 3, 4, 6, 7]},
    {kind: 'column', filter: 'image:-null+image:-\'a.jpg\'', rows: [4, 6], today: []},
    {kind: 'column', filter: 'image:-\'a.jpg\'+image:-\'b.jpg\'', rows: [2, 3, 6, 7], today: [6]},
    {kind: 'column', filter: 'image:~\'a\'', rows: [1, 5]},
    {kind: 'column', filter: 'image:-~\'a\'', rows: [2, 3, 4, 6, 7], today: [4, 6]},
    {kind: 'column', filter: 'image:-~^\'a\'', rows: [2, 3, 4, 6, 7], today: [4, 6]},
    {kind: 'column', filter: 'image:-~$\'jpg\'', rows: [2, 3, 7], today: []},
    {kind: 'column', filter: 'image:-null,status:draft', rows: [1, 4, 5, 6, 7]},
    {kind: 'column', filter: 'status:draft,image:null', rows: [2, 3, 4, 7]},

    // A column that is never NULL
    {kind: 'column, never null', filter: 'status:-draft', rows: [1, 2, 3, 5, 6]},
    {kind: 'column, never null', filter: 'status:null', rows: []},
    {kind: 'column, never null', filter: 'status:-null', rows: ALL},
    {kind: 'column, never null', filter: 'status:-draft+status:-scheduled+featured:true', rows: [1, 3, 5]},

    // A one-to-one relation: posts 2 and 6 have a meta row with no title, 3 and 5 have none
    {kind: 'one-to-one', filter: 'posts_meta.meta_title:one', rows: [1]},
    {kind: 'one-to-one', filter: 'posts_meta.meta_title:-one', rows: [2, 3, 4, 5, 6, 7]},
    {kind: 'one-to-one', filter: '-(posts_meta.meta_title:one)', rows: [2, 3, 4, 5, 6, 7]},
    {kind: 'one-to-one', filter: 'posts_meta.meta_title:null', rows: [2, 3, 5, 6]},
    {kind: 'one-to-one', filter: 'posts_meta.meta_title:-null', rows: [1, 4, 7]},
    {kind: 'one-to-one', filter: '-(posts_meta.meta_title:null)', rows: [1, 4, 7]},
    {kind: 'one-to-one', filter: 'posts_meta.meta_title:[null,one]', rows: [1, 2, 3, 5, 6], today: [1]},
    {kind: 'one-to-one', filter: 'posts_meta.meta_title:-[null,one]', rows: [4, 7], today: [2, 3, 4, 5, 6, 7]},
    {kind: 'one-to-one', filter: 'posts_meta.meta_title:-null+posts_meta.meta_title:-one', rows: [4, 7], today: [2, 3, 4, 5, 6, 7]},
    {kind: 'one-to-one', filter: 'posts_meta.meta_title:-null,status:draft', rows: [1, 4, 7], today: []},
    {kind: 'one-to-one', filter: 'status:draft,posts_meta.meta_title:-null', rows: [1, 4, 7], today: []},
    {kind: 'one-to-one', filter: 'posts_meta.meta_title:null,featured:false', rows: [2, 3, 4, 5, 6], today: [2, 6]},
    {kind: 'one-to-one', filter: 'posts_meta.meta_title:~\'o\'', rows: [1, 4]},
    {kind: 'one-to-one', filter: 'posts_meta.meta_title:-~\'o\'', rows: [2, 3, 5, 6, 7], today: [7]},

    // A many-to-many relation
    {kind: 'many-to-many', filter: 'tag:news', rows: [1, 4, 6]},
    {kind: 'many-to-many', filter: 'tag:-news', rows: [2, 3, 5, 7]},
    {kind: 'many-to-many', filter: '-(tag:news)', rows: [2, 3, 5, 7]},
    {kind: 'many-to-many', filter: 'tag:null', rows: [3, 7], today: [], memoryToday: []},
    {kind: 'many-to-many', filter: 'tag:-null', rows: [1, 2, 4, 5, 6], today: [3, 7], memoryToday: [1, 2, 3, 4, 5, 6, 7]},
    {kind: 'many-to-many', filter: '-(tag:null)', rows: [1, 2, 4, 5, 6], today: [1, 2, 3, 4, 5, 6, 7], memoryToday: [1, 2, 3, 4, 5, 6, 7]},
    {kind: 'many-to-many', filter: '-(tag:-null)', rows: [3, 7], today: [1, 2, 4, 5, 6], memoryToday: []},
    {kind: 'many-to-many', filter: 'tag:[news,tech]', rows: [1, 2, 4, 6]},
    {kind: 'many-to-many', filter: 'tag:-[news,tech]', rows: [3, 5, 7]},
    {kind: 'many-to-many', filter: 'tag:[null,news]', rows: [1, 3, 4, 6, 7], today: [1, 4, 6], memoryToday: [1, 4, 6]},
    {kind: 'many-to-many', filter: 'tag:-[null,news]', rows: [2, 5], today: [2, 3, 5, 7], memoryToday: [2, 3, 5, 7]},
    {kind: 'many-to-many', filter: '-(tag:[null,news])', rows: [2, 5], today: [2, 3, 5, 7], memoryToday: [2, 3, 5, 7]},
    {kind: 'many-to-many', filter: 'tag:-null+tag:-news', rows: [2, 5], today: [2, 3, 5, 7], memoryToday: [2, 3, 5, 7]},
    {kind: 'many-to-many', filter: 'tag:-news+tag:-tech', rows: [3, 5, 7]},
    {kind: 'many-to-many', filter: 'tag:-news+tag:-tech+featured:true', rows: [3, 5, 7]},
    {kind: 'many-to-many', filter: 'tag:news+tag:tech', rows: [1]},
    {kind: 'many-to-many', filter: 'tag:[news+tech]', rows: [1]},
    {kind: 'many-to-many', filter: 'tag:-null,status:draft', rows: [1, 2, 4, 5, 6, 7], today: [3, 4, 7], memoryToday: [1, 2, 3, 4, 5, 6, 7]},
    {kind: 'many-to-many', filter: 'status:draft,tag:null', rows: [3, 4, 7], today: [4, 7], memoryToday: [4, 7]},
    {kind: 'many-to-many', filter: 'tag:~\'ne\'', rows: [1, 4, 6]},
    {kind: 'many-to-many', filter: 'tag:-~\'ne\'', rows: [2, 3, 5, 7], today: [1, 2, 4, 5, 6]},
    {kind: 'many-to-many', filter: 'tag:-~^\'h\'', rows: [1, 2, 3, 6, 7], today: [1, 2, 4, 6]},
    {kind: 'many-to-many', filter: 'tag:news+tags.visibility:internal', rows: [], memoryToday: [4]},
    {kind: 'many-to-many', filter: 'tag:news+tags.visibility:-internal', rows: [1, 6]},

    // A many-to-many relation's column that can be NULL: posts 2 and 6 have a tag with none
    {kind: 'to-many, nullable column', filter: 'tags.description:null', rows: [2, 3, 7], today: [1, 2, 6], memoryToday: [1, 2, 6]},
    {kind: 'to-many, nullable column', filter: 'tags.description:-null', rows: [1, 4, 5, 6], today: [2, 3, 7], memoryToday: [3, 4, 5, 7]},
    {kind: 'to-many, nullable column', filter: 'tags.description:-\'about news\'', rows: [2, 3, 5, 7]},
    {kind: 'to-many, nullable column', filter: 'tags.description:[null,\'about news\']', rows: [1, 2, 3, 4, 6, 7], today: [1, 4, 6], memoryToday: [1, 2, 4, 6]},
    {kind: 'to-many, nullable column', filter: 'tags.description:-[null,\'about news\']', rows: [5], today: [2, 3, 5, 7], memoryToday: [3, 5, 7]},
    {kind: 'to-many, nullable column', filter: 'tags.description:-~\'news\'', rows: [2, 3, 5, 7], today: [4, 5]},

    // A key that stands for several conditions: the post's first tag, when it is public
    {kind: 'expanded key', filter: 'primary_tag:news', rows: [1]},
    {kind: 'expanded key', filter: 'primary_tag:tech', rows: [2]},
    {kind: 'expanded key', filter: 'primary_tag:-tech', rows: [1, 3, 4, 5, 6, 7], today: [1, 6]},
    {kind: 'expanded key', filter: '-(primary_tag:tech)', rows: [1, 3, 4, 5, 6, 7]},
    {kind: 'expanded key', filter: 'primary_tag:null', rows: [3, 4, 5, 7], today: []},
    {kind: 'expanded key', filter: 'primary_tag:-null', rows: [1, 2, 6], today: []},
    {kind: 'expanded key', filter: 'primary_tag:[news,tech]', rows: [1, 2]},
    {kind: 'expanded key', filter: 'primary_tag:-[news,tech]', rows: [3, 4, 5, 6, 7], today: [6]},
    {kind: 'expanded key', filter: 'primary_tag:[null,news]', rows: [1, 3, 4, 5, 7], today: [1]},
    {kind: 'expanded key', filter: 'primary_tag:-[null,news]', rows: [2, 6]},
    {kind: 'expanded key', filter: 'primary_tag:-tech+primary_tag:-news+featured:true', rows: [3, 5, 7], today: [6]},
    {kind: 'expanded key', filter: 'primary_tag:-null+primary_tag:-tech', rows: [1, 6]},
    {kind: 'expanded key', filter: 'primary_tag:-~\'ne\'', rows: [2, 3, 4, 5, 6, 7], today: [2, 6]},

    // A join table's own column
    {kind: 'join table', filter: 'posts_tags.sort_order:1', rows: [1, 4, 6], today: [1, 2, 3, 4, 5, 6, 7], memory: false},
    {kind: 'join table', filter: 'posts_tags.sort_order:-1', rows: [2, 3, 5, 7], today: [1, 2, 3, 4, 5, 6, 7], memory: false},
    {kind: 'join table', filter: '-(posts_tags.sort_order:1)', rows: [2, 3, 5, 7], today: [], memory: false},
    {kind: 'join table', filter: 'posts_tags.sort_order:null', rows: [3, 7], today: [1, 2, 3, 4, 5, 6, 7], memory: false},
    {kind: 'join table', filter: 'posts_tags.sort_order:-null', rows: [1, 2, 4, 5, 6], today: [1, 2, 3, 4, 5, 6, 7], memory: false},
    {kind: 'join table', filter: 'posts_tags.sort_order:1,featured:true', rows: [1, 3, 4, 5, 6, 7], memory: false},
    {kind: 'join table', filter: 'tag:news+posts_tags.sort_order:0', rows: [1], memory: false},
    {kind: 'join table', filter: 'tag:-news+posts_tags.sort_order:0', rows: [2, 3, 4, 5, 6, 7], memory: false},
    {kind: 'join table', filter: 'tag:null+posts_tags.sort_order:0', rows: [3, 7], today: [], memory: false},
    {kind: 'join table', filter: 'tag:-null+posts_tags.sort_order:0', rows: [1, 2, 4, 5, 6], today: [3, 7], memory: false},
    {kind: 'join table', filter: 'tag:news+posts_tags.sort_order:1', rows: [4, 6], memory: false},
    {kind: 'join table', filter: 'tag:news+posts_tags.sort_order:-0', rows: [4, 6], memory: false},
    {kind: 'join table', filter: '(tag:tech+posts_tags.sort_order:1),status:draft', rows: [1, 4, 7], memory: false},

    // An aggregate: the number of tags
    {kind: 'aggregate', filter: 'tag_count:0', rows: [3, 7], memory: false},
    {kind: 'aggregate', filter: 'tag_count:-0', rows: [1, 2, 4, 5, 6], memory: false},
    {kind: 'aggregate', filter: '-(tag_count:0)', rows: [1, 2, 4, 5, 6], memory: false},
    {kind: 'aggregate', filter: 'tag_count:>1', rows: [1, 4, 6], memory: false},
    {kind: 'aggregate', filter: 'tag_count:[0,1]', rows: [2, 3, 5, 7], memory: false},
    {kind: 'aggregate', filter: 'tag_count:-[0,2]', rows: [2, 5], memory: false},
    {kind: 'aggregate', filter: 'tag_count:null', rows: ERROR, memory: false},
    {kind: 'aggregate', filter: 'tag_count:-null', rows: ERROR, memory: false},

    // $elemMatch, as Ghost's member custom field filters write it
    {kind: '$elemMatch', filter: {fields: {$elemMatch: {field_key: 'company'}}}, rows: [1, 2, 4, 5], memory: false},
    {kind: '$elemMatch', filter: {fields: {$not: {$elemMatch: {field_key: 'company'}}}}, rows: [3, 6, 7], memory: false},
    {kind: '$elemMatch', filter: {fields: {$elemMatch: {field_key: 'company', value_text: 'ghost'}}}, rows: [1, 5], memory: false},
    {kind: '$elemMatch', filter: {fields: {$elemMatch: {field_key: 'company', value_text: {$in: ['ghost', 'acme']}}}}, rows: [1, 2, 5], memory: false},
    {kind: '$elemMatch', filter: {$and: [{fields: {$elemMatch: {field_key: 'company'}}}, {fields: {$not: {$elemMatch: {field_key: 'company', value_text: {$in: ['ghost']}}}}}]}, rows: [2, 4], memory: false},
    {kind: '$elemMatch', filter: {fields: {$elemMatch: {field_key: 'company', value_text: {$regex: /c/}}}}, rows: [2], memory: false},
    {kind: '$elemMatch', filter: {fields: {$elemMatch: {field_key: 'company', value_text: null}}}, rows: [4], memory: false},
    {kind: '$elemMatch', filter: {fields: {$elemMatch: {field_key: 'company', value_text: {$ne: 'ghost'}}}}, rows: [2], memory: false},
    {kind: '$elemMatch', filter: {$and: [{fields: {$elemMatch: {field_key: 'company', value_text: 'ghost'}}}, {fields: {$elemMatch: {field_key: 'city', value_text: 'berlin'}}}]}, rows: [1], memory: false},
    {kind: '$elemMatch', filter: {$or: [{fields: {$elemMatch: {field_key: 'city'}}}, {status: 'draft'}]}, rows: [1, 4, 6, 7], memory: false},
    {kind: '$elemMatch', filter: {$or: [{fields: {$not: {$elemMatch: {field_key: 'company'}}}}, {featured: true}]}, rows: [1, 3, 5, 6, 7], memory: false},
    {kind: '$elemMatch', filter: {$nor: [{fields: {$elemMatch: {field_key: 'company', value_text: 'ghost'}}}]}, rows: [2, 3, 4, 6, 7], memory: false}
];

/*
 * Equalities the rule makes hold for every kind of key, as pairs of filters that select the same
 * rows. `contains` is a ~ condition on the key, for keys that take one. An aggregate rejects null
 * on both sides of an equality that names it.
 */
const keys = [
    {kind: 'column', key: 'image', a: '\'a.jpg\'', b: '\'b.jpg\'', contains: '~\'a\''},
    {kind: 'column, never null', key: 'status', a: 'draft', b: 'published', contains: '~\'dr\''},
    {kind: 'one-to-one', key: 'posts_meta.meta_title', a: 'one', b: 'four', contains: '~\'o\''},
    {kind: 'many-to-many', key: 'tag', a: 'news', b: 'tech', contains: '~\'ne\''},
    {kind: 'to-many, nullable column', key: 'tags.description', a: '\'about news\'', b: '\'staff only\'', contains: '~\'news\''},
    {kind: 'expanded key', key: 'primary_tag', a: 'news', b: 'tech', contains: '~\'ne\''},
    {kind: 'join table', key: 'posts_tags.sort_order', a: '0', b: '1'},
    {kind: 'aggregate', key: 'tag_count', a: '0', b: '2'}
];

const equalities = [
    {name: 'k:-a is -(k:a)', pair: ({key: k, a}) => [`${k}:-${a}`, `-(${k}:${a})`]},
    {name: 'k:-null is -(k:null)', pair: ({key: k}) => [`${k}:-null`, `-(${k}:null)`]},
    {name: 'k:[a,b] is k:a,k:b', pair: ({key: k, a, b}) => [`${k}:[${a},${b}]`, `${k}:${a},${k}:${b}`]},
    {name: 'k:-a+k:-b is k:-[a,b]', pair: ({key: k, a, b}) => [`${k}:-${a}+${k}:-${b}`, `${k}:-[${a},${b}]`]},
    {name: 'k:[null,a] is k:null,k:a', pair: ({key: k, a}) => [`${k}:[null,${a}]`, `${k}:null,${k}:${a}`]},
    {name: 'k:-[null,a] is k:-null+k:-a', pair: ({key: k, a}) => [`${k}:-[null,${a}]`, `${k}:-null+${k}:-${a}`]},
    {name: 'k:-~x is -(k:~x)', pair: ({key: k, contains}) => contains && [`${k}:-${contains}`, `-(${k}:${contains})`]}
];

// Laws that don't hold today, by key
const brokenToday = {
    image: ['k:-a is -(k:a)', 'k:[null,a] is k:null,k:a', 'k:-~x is -(k:~x)'],
    'posts_meta.meta_title': ['k:[null,a] is k:null,k:a', 'k:-~x is -(k:~x)', 'compiling a query twice selects the same rows'],
    tag: ['k:-null is -(k:null)', 'k:-~x is -(k:~x)', 'k:null and k:-null split all rows with no overlap'],
    'tags.description': ['k:-null is -(k:null)', 'k:[null,a] is k:null,k:a', 'k:-~x is -(k:~x)', 'k:null and k:-null split all rows with no overlap'],
    primary_tag: ['k:-a is -(k:a)', 'k:-null is -(k:null)', 'k:-~x is -(k:~x)', 'k:null and k:-null split all rows with no overlap'],
    'posts_tags.sort_order': ['k:-a is -(k:a)', 'k:-null is -(k:null)', 'k:[a,b] is k:a,k:b', 'k:[null,a] is k:null,k:a', 'k:null and k:-null split all rows with no overlap']
};

const isBrokenToday = (key, law) => (brokenToday[key] || []).includes(law);

const sameRows = async (left, right) => JSON.stringify(await selectedRows(left)) === JSON.stringify(await selectedRows(right));

const splitsAllRows = async (k) => {
    const withNone = await selectedRows(`${k}:null`);
    const withSome = await selectedRows(`${k}:-null`);

    if (withNone === ERROR || withSome === ERROR) {
        return withNone === withSome;
    }

    return JSON.stringify([...withNone, ...withSome].sort((x, y) => x - y)) === JSON.stringify(ALL);
};

const compilesTheSameTwice = async (filters) => {
    for (const filter of filters) {
        if (JSON.stringify(await selectedRows(filter)) !== JSON.stringify(await selectedRowsAfterRendering(filter))) {
            return false;
        }
    }

    return true;
};

// The cases of one kind that don't select what they should: the rule's rows, or `today` where
// today's code selects others
const wrongRowsFromDatabase = async (kind) => {
    const wrong = [];

    for (const {filter, rows, today} of cases.filter(c => c.kind === kind)) {
        const expected = today === undefined ? rows : today;
        const actual = await selectedRows(filter);

        if (JSON.stringify(actual) !== JSON.stringify(expected)) {
            wrong.push({filter: label(filter), expected, actual});
        }
    }

    return wrong;
};

const wrongMatchesInMemory = (kind) => {
    const wrong = [];

    for (const {filter, rows, memoryToday} of cases.filter(c => c.kind === kind)) {
        const expected = memoryToday === undefined ? rows : memoryToday;
        const actual = matchedInMemory(filter);

        if (JSON.stringify(actual) !== JSON.stringify(expected)) {
            wrong.push({filter, expected, actual});
        }
    }

    return wrong;
};

// The equalities on one key that hold when they are listed as broken today, or the other way
const wrongEqualities = async (k) => {
    const entry = keys.find(({key}) => key === k);
    const holds = {};

    for (const {name, pair} of equalities) {
        const filters = pair(entry);

        if (filters) {
            holds[name] = await sameRows(...filters);
        }
    }

    holds['k:null and k:-null split all rows with no overlap'] = await splitsAllRows(k);
    holds['compiling a query twice selects the same rows'] = await compilesTheSameTwice([`${k}:null`, `${k}:-null`, `${k}:-${entry.a}`, `${k}:[null,${entry.a}]`]);

    return Object.entries(holds)
        .filter(([law, held]) => held === isBrokenToday(k, law))
        .map(([law, held]) => (held ? `${law}: holds, but is listed as broken today` : `${law}: does not hold`));
};

describe('What a filter selects, by the kind of key it names', function () {
    before(utils.db.setup('rule'));
    after(utils.db.teardown('rule'));

    describe('Rows from the database', function () {
        it('a column that can be NULL', async function () {
            (await wrongRowsFromDatabase('column')).should.eql([]);
        });

        it('a column that is never NULL', async function () {
            (await wrongRowsFromDatabase('column, never null')).should.eql([]);
        });

        it('a one-to-one relation', async function () {
            (await wrongRowsFromDatabase('one-to-one')).should.eql([]);
        });

        it('a many-to-many relation', async function () {
            (await wrongRowsFromDatabase('many-to-many')).should.eql([]);
        });

        it('a many-to-many relation\'s column that can be NULL', async function () {
            (await wrongRowsFromDatabase('to-many, nullable column')).should.eql([]);
        });

        it('a key that stands for several conditions', async function () {
            (await wrongRowsFromDatabase('expanded key')).should.eql([]);
        });

        it('a join table\'s column, alone and beside its relation', async function () {
            (await wrongRowsFromDatabase('join table')).should.eql([]);
        });

        it('an aggregate', async function () {
            (await wrongRowsFromDatabase('aggregate')).should.eql([]);
        });

        it('$elemMatch, read literally', async function () {
            (await wrongRowsFromDatabase('$elemMatch')).should.eql([]);
        });
    });

    describe('Matching JSON objects in memory', function () {
        it('a column that can be NULL', function () {
            wrongMatchesInMemory('column').should.eql([]);
        });

        it('a column that is never NULL', function () {
            wrongMatchesInMemory('column, never null').should.eql([]);
        });

        it('a one-to-one relation', function () {
            wrongMatchesInMemory('one-to-one').should.eql([]);
        });

        it('a many-to-many relation', function () {
            wrongMatchesInMemory('many-to-many').should.eql([]);
        });

        it('a many-to-many relation\'s column that can be NULL', function () {
            wrongMatchesInMemory('to-many, nullable column').should.eql([]);
        });

        it('a key that stands for several conditions', function () {
            wrongMatchesInMemory('expanded key').should.eql([]);
        });
    });

    describe('Equalities', function () {
        it('a column that can be NULL', async function () {
            (await wrongEqualities('image')).should.eql([]);
        });

        it('a column that is never NULL', async function () {
            (await wrongEqualities('status')).should.eql([]);
        });

        it('a one-to-one relation', async function () {
            (await wrongEqualities('posts_meta.meta_title')).should.eql([]);
        });

        it('a many-to-many relation', async function () {
            (await wrongEqualities('tag')).should.eql([]);
        });

        it('a many-to-many relation\'s column that can be NULL', async function () {
            (await wrongEqualities('tags.description')).should.eql([]);
        });

        it('a key that stands for several conditions', async function () {
            (await wrongEqualities('primary_tag')).should.eql([]);
        });

        it('a join table\'s column', async function () {
            (await wrongEqualities('posts_tags.sort_order')).should.eql([]);
        });

        it('an aggregate', async function () {
            (await wrongEqualities('tag_count')).should.eql([]);
        });

        it('$elemMatch: $not selects the rows the $elemMatch doesn\'t', async function () {
            const some = await selectedRows({fields: {$elemMatch: {field_key: 'company', value_text: 'ghost'}}});
            const none = await selectedRows({fields: {$not: {$elemMatch: {field_key: 'company', value_text: 'ghost'}}}});

            [...some, ...none].sort((x, y) => x - y).should.eql(ALL);
        });

        it('$elemMatch: compiling a query twice selects the same rows', async function () {
            (await compilesTheSameTwice(cases.filter(({kind}) => kind === '$elemMatch').map(({filter}) => filter))).should.be.true();
        });
    });
});
