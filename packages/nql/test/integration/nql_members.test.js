const utils = require('../utils');
const nql = require('../../lib/nql');

const knex = utils.db.client;

// The relation types and names of Ghost's member filter, over the tables in ./members.
// Members (see ./members/fixtures/base.json):
//  1: paid, seen 2026-11-01, label vip, tier gold, weekly newsletter, active subscription, company Ghost, opens 40%
//  2: paid, never seen, tier gold, weekly newsletter, active subscription, company Acme, opens 33%
//  3: free, seen 2026-10-01, label vip, weekly newsletter, opens 34%
//  4: free, never seen, weekly and daily newsletters, no open rate
//  5: comped, seen 2026-11-20, label vip, tier silver, daily newsletter, canceled subscription, company Ghost, opens 100%
//  6: paid, seen 2025-01-01, labels vip and beta, tier gold, no newsletter, active subscription, company with no value, opens 0%
const options = {
    relations: {
        labels: {
            tableName: 'labels',
            type: 'manyToMany',
            joinTable: 'members_labels',
            joinFrom: 'member_id',
            joinTo: 'label_id'
        },
        products: {
            tableName: 'products',
            type: 'manyToMany',
            joinTable: 'members_products',
            joinFrom: 'member_id',
            joinTo: 'product_id'
        },
        newsletters: {
            tableName: 'newsletters',
            type: 'manyToMany',
            joinTable: 'members_newsletters',
            joinFrom: 'member_id',
            joinTo: 'newsletter_id'
        },
        subscriptions: {
            tableName: 'members_stripe_customers_subscriptions',
            tableNameAs: 'subscriptions',
            type: 'manyToMany',
            joinTable: 'members_current_subscription',
            joinFrom: 'member_id',
            joinTo: 'subscription_id',
            joinToForeign: 'id'
        },
        metafields: {
            tableName: 'members_metafield_values',
            tableNameAs: 'metafields',
            type: 'oneToOne',
            joinFrom: 'member_id'
        },
        label_count: {
            type: 'aggregate',
            aggregate: {fn: 'countDistinct', column: 'members_labels.label_id'},
            tableName: 'members_labels',
            joinFrom: 'member_id'
        }
    },
    expansions: [
        {key: 'label', replacement: 'labels.slug'},
        {key: 'tier', replacement: 'products.slug'}
    ]
};

const memberIds = filter => nql(filter, options)
    .querySQL(knex('members'))
    .select('members.id')
    .orderBy('members.id')
    .then(rows => rows.map(row => row.id));

// Every test returns different members if the negated group is dropped or isn't negated.
// Unless a test says otherwise, its group also tests last_seen_at, which is NULL for members
// 2 and 4, who have never been seen. A comparison with NULL is unknown and so is its plain
// SQL NOT, so those tests also fail if the group is negated with a plain NOT.
describe('Negated groups on members', function () {
    before(utils.db.setup('members'));
    after(utils.db.teardown('members'));

    it('leaves the members a group matches out of a newsletter audience', async function () {
        // No column this group tests holds a NULL
        (await memberIds('newsletters.slug:weekly+-(status:paid+label:vip)')).should.eql([2, 3, 4]);
    });

    it('keeps the members who were never seen when the group tests last_seen_at', async function () {
        (await memberIds('newsletters.slug:weekly+-(last_seen_at:>\'2026-10-15\')')).should.eql([2, 3, 4]);
    });

    it('leaves out a group that ORs a tier with a column', async function () {
        (await memberIds('-(tier:gold,last_seen_at:>\'2026-10-15\')')).should.eql([3, 4]);
    });

    it('applies inside an OR', async function () {
        (await memberIds('status:comped,-(last_seen_at:>\'2026-10-15\')')).should.eql([2, 3, 4, 5, 6]);
    });

    it('leaves out a group on the current subscription', async function () {
        (await memberIds('-(subscriptions.status:active,last_seen_at:>\'2026-10-15\')')).should.eql([3, 4]);
    });

    it('leaves out a group on a custom field value, keeping members with another value or none', async function () {
        (await memberIds('-((metafields.metafield_key:company+metafields.value_text:Ghost),last_seen_at:<\'2026-01-01\')')).should.eql([2, 3, 4]);
    });

    it('leaves out a group on a count of labels', async function () {
        (await memberIds('-(label_count:>1,last_seen_at:>\'2026-10-15\')')).should.eql([2, 3, 4]);
    });

    it('leaves out the members who have every one of several labels', async function () {
        (await memberIds('-(labels.slug:[vip+beta],last_seen_at:>\'2026-10-15\')')).should.eql([2, 3, 4]);
    });

    it('leaves out a group that holds a negated group', async function () {
        // The inner group is the members without the gold tier: 3, 4 and 5
        (await memberIds('-(last_seen_at:>\'2026-10-15\',-(tier:gold))')).should.eql([2, 6]);
    });

    it('leaves out two groups', async function () {
        (await memberIds('-(label:vip)+-(last_seen_at:>\'2026-10-15\')')).should.eql([2, 4]);
    });

    it('leaves out two groups that each negate the same key', async function () {
        // No column these groups test holds a NULL. Each group is the members with that label
        (await memberIds('-(label:-vip)+-(label:-beta)')).should.eql([6]);
    });
});

describe('Decimal numbers on members', function () {
    before(utils.db.setup('members'));
    after(utils.db.teardown('members'));

    it('compares with the decimal as written', async function () {
        (await memberIds('email_open_rate:<33.5')).should.eql([2, 6]);
        (await memberIds('email_open_rate:>33.5')).should.eql([1, 3, 5]);
        (await memberIds('email_open_rate:33.5')).should.eql([]);
        (await memberIds('email_open_rate:[33.5,34]')).should.eql([3]);
    });

    it('compares whole numbers as before', async function () {
        (await memberIds('email_open_rate:<33')).should.eql([6]);
        (await memberIds('email_open_rate:33')).should.eql([2]);
        (await memberIds('email_open_rate:[33,34]')).should.eql([2, 3]);
    });
});

const fixtures = require('./members/fixtures/base.json');

const relatedRows = (member, links, key, table) => links
    .filter(link => link.member_id === member.id)
    .map(link => fixtures[table].find(row => row.id === link[key]));

const memberObjects = fixtures.members.map((member) => {
    const labels = relatedRows(member, fixtures.members_labels, 'label_id', 'labels');
    const products = relatedRows(member, fixtures.members_products, 'product_id', 'products');
    const metafields = fixtures.members_metafield_values.find(row => row.member_id === member.id);
    return Object.assign({}, member, {labels, products, label_count: labels.length}, metafields && {metafields});
});

const everyone = [1, 2, 3, 4, 5, 6];

const expectMembers = async (filter, ids, extra = {}) => {
    const query = () => nql(filter, Object.assign({}, options, extra));
    const rows = await query().querySQL(knex('members')).select('members.id').orderBy('members.id');
    rows.map(row => row.id).should.eql(ids, `${filter} in SQL`);
    memberObjects.filter(member => query().queryJSON(member)).map(member => member.id).should.eql(ids, `${filter} in memory`);
};

describe('Empty lists on members', function () {
    before(utils.db.setup('members'));
    after(utils.db.teardown('members'));

    it('matches no member for an empty list of a column, and every member for its negation', async function () {
        await expectMembers('status:[]', []);
        await expectMembers('status:-[]', everyone);
        await expectMembers('last_seen_at:-[]', everyone);
    });

    it('matches no member for an empty list of labels, and every member for its negation, including members with no label', async function () {
        await expectMembers('label:[]', []);
        await expectMembers('label:-[]', everyone);
        await expectMembers('labels.slug:-[]', everyone);
    });

    it('combines an empty list of labels with other conditions', async function () {
        await expectMembers('label:[]+status:paid', []);
        await expectMembers('label:-[]+status:paid', [1, 2, 6]);
        await expectMembers('label:[],status:free', [3, 4]);
        await expectMembers('label:-[],status:free', everyone);
    });

    it('combines an empty list of labels with other conditions on labels', async function () {
        await expectMembers('label:[]+label:vip', []);
        await expectMembers('label:-[]+label:vip', [1, 3, 5, 6]);
        await expectMembers('label:[],label:beta', [6]);
        await expectMembers('labels.slug:[]+labels.id:2', []);
        await expectMembers('labels.slug:-[]+labels.id:2', [6]);
        await expectMembers('labels.slug:[],labels.id:2', [6]);
    });

    it('negates a group that holds an empty list', async function () {
        await expectMembers('-(label:[])', everyone);
        await expectMembers('-(label:-[])', []);
        await expectMembers('-(label:[],status:free)', [1, 2, 5, 6]);
    });

    it('matches no member for an empty list on a one-to-one relation, and every member for its negation, including members with no row', async function () {
        await expectMembers('metafields.value_text:[]', []);
        await expectMembers('metafields.value_text:-[]', everyone);
        await expectMembers('metafields.value_text:[],metafields.value_text:Acme', [2]);
        await expectMembers('metafields.value_text:-[]+metafields.value_text:Ghost', [1, 5]);
    });

    it('matches no member for an empty list of label counts, and every member for its negation', async function () {
        await expectMembers('label_count:[]', []);
        await expectMembers('label_count:-[]', everyone);
        await expectMembers('label_count:[],label_count:0', [2, 4]);
        await expectMembers('label_count:-[]+label_count:>1', [6]);
        await expectMembers('-(label_count:[],label_count:0)', [1, 3, 5, 6]);
    });

    it('keeps an empty list through overrides, defaults and a transformer', async function () {
        await expectMembers('label:[]', [], {overrides: 'status:paid'});
        await expectMembers('label:-[]', [1, 2, 6], {overrides: 'status:paid'});
        await expectMembers('label:-[]', [3, 4], {defaults: 'status:free'});
        await expectMembers('status:-[]', everyone, {defaults: 'status:free'});

        const transformer = nql.utils.mapKeyValues({key: {from: 'level', to: 'products.slug'}, values: [{from: 'top', to: 'gold'}]});
        await expectMembers('level:[top]', [1, 2, 6], {transformer});
        await expectMembers('level:[]', [], {transformer});
        await expectMembers('level:-[]', everyone, {transformer});
    });
});

describe('Negated groups on JSON objects', function () {
    it('matches an object the group does not match', function () {
        const query = nql('newsletters:weekly+-(status:paid+labels:vip)');

        query.queryJSON({newsletters: ['weekly'], status: 'paid', labels: ['vip']}).should.eql(false);
        query.queryJSON({newsletters: ['weekly'], status: 'paid', labels: []}).should.eql(true);
        query.queryJSON({newsletters: ['weekly'], status: 'free', labels: ['vip']}).should.eql(true);
    });

    it('matches an object with no value in the field the group tests', function () {
        const query = nql('-(last_seen_at:>\'2026-10-15\')');

        query.queryJSON({last_seen_at: '2026-11-01 10:00:00'}).should.eql(false);
        query.queryJSON({last_seen_at: null}).should.eql(true);
        query.queryJSON({}).should.eql(true);
    });
});
