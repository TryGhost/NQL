require('./utils');

const sinon = require('sinon');

const scope = require('../lib/scope');
const {parse} = require('../');

describe('Parser', function () {
    var parserError = /^Query Error: unexpected character in filter at char/;

    describe('Simple Expressions', function () {
        it('should parse simple id & value combos', function () {
            parse('id:3').should.eql({id: 3});

            parse('slug:getting-started').should.eql({slug: 'getting-started'});
        });
    });

    describe('Comparison Query Operators', function () {
        it('can parse standard equals', function () {
            parse('count:5').should.eql({count: 5});

            parse('tag:getting-started').should.eql({tag: 'getting-started'});

            parse('author:\'Joe Bloggs\'').should.eql({author: 'Joe Bloggs'});

            parse('author:123-test').should.eql({author: '123-test'});
        });

        it('can parse not equals', function () {
            parse('count:-5').should.eql({count: {$ne: 5}});

            parse('tag:-getting-started').should.eql({tag: {$ne: 'getting-started'}});

            parse('author:-\'Joe Bloggs\'').should.eql({author: {$ne: 'Joe Bloggs'}});
        });

        it('can parse greater than', function () {
            parse('count:>5').should.eql({count: {$gt: 5}});

            parse('tag:>getting-started').should.eql({tag: {$gt: 'getting-started'}});

            parse('author:>\'Joe Bloggs\'').should.eql({author: {$gt: 'Joe Bloggs'}});
        });

        it('can parse less than', function () {
            parse('count:<5').should.eql({count: {$lt: 5}});

            parse('tag:<getting-started').should.eql({tag: {$lt: 'getting-started'}});

            parse('author:<\'Joe Bloggs\'').should.eql({author: {$lt: 'Joe Bloggs'}});
        });

        it('can parse greater than or equals', function () {
            parse('count:>=5').should.eql({count: {$gte: 5}});

            parse('tag:>=getting-started').should.eql({tag: {$gte: 'getting-started'}});

            parse('author:>=\'Joe Bloggs\'').should.eql({author: {$gte: 'Joe Bloggs'}});
        });

        it('can parse less than or equals', function () {
            parse('count:<=5').should.eql({count: {$lte: 5}});

            parse('tag:<=getting-started').should.eql({tag: {$lte: 'getting-started'}});

            parse('author:<=\'Joe Bloggs\'').should.eql({author: {$lte: 'Joe Bloggs'}});
        });

        it('can parse IN with single value', function () {
            parse('count:[5]').should.eql({count: {$in: [5]}});

            parse('tag:[getting-started]').should.eql({tag: {$in: ['getting-started']}});

            parse('author:[\'Joe Bloggs\']').should.eql({author: {$in: ['Joe Bloggs']}});
        });

        it('can parse NOT IN with single value', function () {
            parse('count:-[5]').should.eql({count: {$nin: [5]}});

            parse('tag:-[getting-started]').should.eql({tag: {$nin: ['getting-started']}});

            parse('author:-[\'Joe Bloggs\']').should.eql({author: {$nin: ['Joe Bloggs']}});
        });

        it('can parse IN with multiple values', function () {
            parse('count:[5, 8, 12]').should.eql({count: {$in: [5, 8, 12]}});

            parse('tag:[getting-started, ghost, really-long-1]')
                .should.eql({tag: {$in: ['getting-started', 'ghost', 'really-long-1']}});

            parse('author:[\'Joe Bloggs\', \'John O\\\'Nolan\', \'Hello World\']')
                .should.eql({author: {$in: ['Joe Bloggs', 'John O\'Nolan', 'Hello World']}});
        });

        it('can parse NOT IN with multiple values', function () {
            parse('count:-[5, 8, 12]').should.eql({count: {$nin: [5, 8, 12]}});

            parse('tag:-[getting-started, ghost, really-long-1]')
                .should.eql({tag: {$nin: ['getting-started', 'ghost', 'really-long-1']}});

            parse('author:-[\'Joe Bloggs\', \'John O\\\'Nolan\', \'Hello World\']')
                .should.eql({author: {$nin: ['Joe Bloggs', 'John O\'Nolan', 'Hello World']}});
        });

        it('can parse IN and NOT IN with an empty list', function () {
            parse('tags:[]').should.eql({tags: {$in: []}});
            parse('tags:-[]').should.eql({tags: {$nin: []}});
            parse('tags:[]+id:-123').should.eql({$and: [{tags: {$in: []}}, {id: {$ne: 123}}]});
            parse('tags:-[],featured:true').should.eql({$or: [{tags: {$nin: []}}, {featured: true}]});
            parse('-(tags:[])').should.eql({$nor: [{tags: {$in: []}}]});
            parse('tag:[]', {aliases: {tag: 'tags.slug'}}).should.eql({'tags.slug': {$in: []}});
        });

        it('reads whitespace inside an empty list as an empty list', function () {
            parse('tags:[ ]').should.eql({tags: {$in: []}});
            parse('tags:-[ ]').should.eql({tags: {$nin: []}});
            parse('tags:[\n\t]+id:-123').should.eql({$and: [{tags: {$in: []}}, {id: {$ne: 123}}]});
        });

        it('reads an empty list as a value, and still rejects a key with no value', function () {
            parse('tag:[]+id:-123').should.eql({$and: [{tag: {$in: []}}, {id: {$ne: 123}}]});

            ['tag:', 'tag:+id:-123', 'tag:-', 'tag:-+id:-123'].forEach(function (filter) {
                (function () {
                    parse(filter);
                }).should.throw(parserError);
            });
        });

        it('reads an empty list, and still rejects a separator with a value missing beside it', function () {
            parse('tags:[]').should.eql({tags: {$in: []}});

            ['tags:[,]', 'tags:[a,]', 'tags:[,a]', 'tags:-[,]', 'tags:[+]', 'tags:[a+]', 'tags:[+a]'].forEach(function (filter) {
                (function () {
                    parse(filter);
                }).should.throw(parserError);
            });
        });

        it('reads an empty list only where a list of values can stand', function () {
            parse('tags:-[]').should.eql({tags: {$nin: []}});

            ['tags:>[]', 'tags:<=[]', 'tags:~[]', 'tags:--[]', 'tags:[[]]', '-[]', '([])'].forEach(function (filter) {
                (function () {
                    parse(filter);
                }).should.throw(parserError);
            });
        });

        it('can parse ALL OF with multiple values', function () {
            parse('count:[5+8+12]').should.eql({count: {$all: [5, 8, 12]}});

            parse('tag:[getting-started+ghost+really-long-1]')
                .should.eql({tag: {$all: ['getting-started', 'ghost', 'really-long-1']}});

            parse('author:[\'Joe Bloggs\'+\'John O\\\'Nolan\']')
                .should.eql({author: {$all: ['Joe Bloggs', 'John O\'Nolan']}});
        });

        it('keeps single-value and comma lists as IN, not ALL', function () {
            parse('tag:[ghost]').should.eql({tag: {$in: ['ghost']}});
            parse('tag:[ghost, getting-started]').should.eql({tag: {$in: ['ghost', 'getting-started']}});
        });

        it('parses ALL OF alongside other conditions', function () {
            parse('tag:[ghost+getting-started]+featured:true')
                .should.eql({$and: [{tag: {$all: ['ghost', 'getting-started']}}, {featured: true}]});
        });

        it('rejects mixing AND and OR separators in a value list', function () {
            (function () {
                parse('tag:[ghost+getting-started, photo]');
            }).should.throw(/unexpected character/);

            (function () {
                parse('tag:[ghost, getting-started+photo]');
            }).should.throw(/unexpected character/);
        });

        it('rejects negating an ALL OF group', function () {
            // Negated all-of is intentionally unsupported: `-[a+b]` would mean
            // "missing at least one" (¬a OR ¬b), but a leading `-` reads as
            // "exclude these tags" — that intent is the NOT IN form `-[a,b]`.
            // Both spellings must fail rather than silently pick a meaning.
            (function () {
                parse('tag:-[ghost+getting-started]');
            }).should.throw(/unexpected character/);

            (function () {
                parse('-tag:[ghost+getting-started]');
            }).should.throw(/unexpected character/);
        });

        it('still parses a negated comma list as NOT IN (the "is none of" case)', function () {
            parse('tag:-[ghost, getting-started]')
                .should.eql({tag: {$nin: ['ghost', 'getting-started']}});
        });

        it('can parse CONTAINS, STARTSWITH and ENDSWITH with and without NOT', function () {
            parse(`email:~'gmail.com'`).should.eql({email: {$regex: /gmail\.com/i}});

            parse(`email:-~'gmail.com'`).should.eql({email: {$not: /gmail\.com/i}});

            parse(`email:~^'gmail.com'`).should.eql({email: {$regex: /^gmail\.com/i}});

            parse(`email:-~^'gmail.com'`).should.eql({email: {$not: /^gmail\.com/i}});

            parse(`email:~$'gmail.com'`).should.eql({email: {$regex: /gmail\.com$/i}});

            parse(`email:-~$'gmail.com'`).should.eql({email: {$not: /gmail\.com$/i}});
        });

        it('can parse CONTAINS, STARTSWITH and ENDSWITH and handle regexchars', function () {
            parse(`email:~'.*+?^$(){}|[]\\'`).should.eql({email: {$regex: /\.\*\+\?\^\$\(\)\{\}\|\[\]\\/i}});
        });

        it('can parse CONTAINS, STARTSWITH and ENDSWITH and handle quotes', function () {
            parse(`name:~'john o\\'nolan'`).should.eql({name: {$regex: /john o'nolan/i}});

            parse(`name:~'john o\\"nolan'`).should.eql({name: {$regex: /john o"nolan/i}});

            // TODO: Fix this BUG
            (function () {
                parse(`name:~'john o"nolan'`);
            }).should.throw();

            // This will probably never be possible
            (function () {
                parse(`name:~'john o'nolan'`);
            }).should.throw();
        });
    });

    describe('Values', function () {
        it('can parse null', function () {
            parse('image:null').should.eql({image: null});
        });

        it('can parse NOT null', function () {
            parse('image:-null').should.eql({image: {$ne: null}});
        });

        it('can parse true', function () {
            parse('featured:true').should.eql({featured: true});
        });

        it('can parse NOT true', function () {
            parse('featured:-true').should.eql({featured: {$ne: true}});
        });

        it('can parse false', function () {
            parse('featured:false').should.eql({featured: false});
        });

        it('can parse NOT false', function () {
            parse('featured:-false').should.eql({featured: {$ne: false}});
        });

        it('can parse a Number', function () {
            parse('count:5').should.eql({count: 5});
        });

        it('can parse NOT a Number', function () {
            parse('count:-5').should.eql({count: {$ne: 5}});
        });

        it('can parse a decimal Number', function () {
            parse('email_open_rate:33.5').should.eql({email_open_rate: 33.5});
            parse('email_open_rate:33.25').should.eql({email_open_rate: 33.25});
            parse('email_open_rate:>33.5').should.eql({email_open_rate: {$gt: 33.5}});
            parse('email_open_rate:-0.5').should.eql({email_open_rate: {$ne: 0.5}});
            parse('email_open_rate:[1.5,2]').should.eql({email_open_rate: {$in: [1.5, 2]}});
        });

        it('reads leading and trailing zeros as the same Number', function () {
            parse('count:1.0').should.eql({count: 1});
            parse('count:1.0000000000000000').should.eql({count: 1});
            parse('count:01.5').should.eql({count: 1.5});
            parse('count:007').should.eql({count: 7});
        });

        it('reads a whole Number too long for exact digits as text', function () {
            parse('count:12345678901234567890').should.eql({count: '12345678901234567890'});
            parse('count:9007199254740993').should.eql({count: '9007199254740993'});
            parse('count:9007199254740991').should.eql({count: 9007199254740991});
        });

        it('keeps all-digit ids as text in a list', function () {
            parse('id:[123456789012345678901234,abc]').should.eql({id: {$in: ['123456789012345678901234', 'abc']}});
            parse('id:[000000000000000000000001,abc]').should.eql({id: {$in: ['000000000000000000000001', 'abc']}});
            parse('count:0000000000000001').should.eql({count: 1});
            parse('count:00000000000000001').should.eql({count: '00000000000000001'});
        });

        it('reads an exponent, or a point with no digit before it, as text', function () {
            parse('count:1e5').should.eql({count: '1e5'});
            parse('count:.5').should.eql({count: '.5'});
        });

        it('rejects a Number that ends in a point', function () {
            (function () {
                parse('count:1.');
            }).should.throw(parserError);
        });
    });

    describe('Logical Query Operators', function () {
        // @TODO support implicit and?
        it('$and', function () {
            parse('page:false+status:published')
                .should.eql({$and: [{page: false}, {status: 'published'}]});
        });

        // @TODO or with same property is in?
        it('$or', function () {
            parse('page:true,featured:true')
                .should.eql({$or: [{page: true}, {featured: true}]});

            parse('page:true,page:false')
                .should.eql({$or: [{page: true}, {page: false}]});
        });
    });

    describe('Grouping', function () {
        it('ungroups top level group', function () {
            parse('(status:published)').should.eql({status: 'published'});
        });

        it('ungroups top level group with logical query operator', function () {
            parse('(page:false+status:published)')
                .should.eql({$and: [{page: false}, {status: 'published'}]});
        });

        it('reads a group that holds only another group as that group', function () {
            parse('((status:published))').should.eql({status: 'published'});
            parse('(((status:published)))').should.eql({status: 'published'});
            parse('((page:false+status:published))')
                .should.eql({$and: [{page: false}, {status: 'published'}]});
        });

        it('reads a group that holds only another group as that group, among other clauses', function () {
            parse('page:false+((status:published))')
                .should.eql({$and: [{page: false}, {status: 'published'}]});
            parse('((status:published))+page:false')
                .should.eql({$and: [{status: 'published'}, {page: false}]});
            parse('page:false,((status:published))')
                .should.eql({$or: [{page: false}, {status: 'published'}]});
            parse('((page:false,featured:true))+((status:published))')
                .should.eql({
                    $and: [
                        {$or: [{page: false}, {featured: true}]},
                        {status: 'published'}
                    ]
                });
        });

        it('reads a property with the name the group mark used to have', function () {
            parse('yg:ab').should.eql({yg: 'ab'});
            parse('(yg:ab)').should.eql({yg: 'ab'});
            parse('yg:ab+page:false').should.eql({$and: [{yg: 'ab'}, {page: false}]});
            parse('((yg:ab)),page:false').should.eql({$or: [{yg: 'ab'}, {page: false}]});
        });

        it('ungroups top level group with nested groups', function () {
            parse('(page:false,(status:published+featured:true))')
                .should.eql({
                    $or: [
                        {page: false},
                        {
                            $and: [
                                {status: 'published'},
                                {featured: true}
                            ]
                        }
                    ]
                });
        });
    });

    describe('Negated groups', function () {
        it('parses a negated group to a $nor of the group', function () {
            parse('-(status:published)').should.eql({$nor: [{status: 'published'}]});

            parse('-(featured:true+tag:news)')
                .should.eql({$nor: [{$and: [{featured: true}, {tag: 'news'}]}]});

            parse('-(tag:news,tag:photo)')
                .should.eql({$nor: [{$or: [{tag: 'news'}, {tag: 'photo'}]}]});
        });

        it('parses a negated group next to other clauses', function () {
            parse('newsletters.slug:weekly+-(status:paid+labels.slug:vip)')
                .should.eql({
                    $and: [
                        {'newsletters.slug': 'weekly'},
                        {$nor: [{$and: [{status: 'paid'}, {'labels.slug': 'vip'}]}]}
                    ]
                });

            parse('-(status:paid)+featured:true')
                .should.eql({$and: [{$nor: [{status: 'paid'}]}, {featured: true}]});

            parse('featured:true,-(status:draft+tag:news)')
                .should.eql({
                    $or: [
                        {featured: true},
                        {$nor: [{$and: [{status: 'draft'}, {tag: 'news'}]}]}
                    ]
                });
        });

        it('parses a negated group inside a negated group', function () {
            parse('-(featured:true+-(tag:news))')
                .should.eql({$nor: [{$and: [{featured: true}, {$nor: [{tag: 'news'}]}]}]});
        });

        it('reads the brackets around and inside a negated group as the group', function () {
            parse('(-(status:draft))').should.eql({$nor: [{status: 'draft'}]});
            parse('-((status:draft))').should.eql({$nor: [{status: 'draft'}]});
            parse('-((status:draft+featured:true))')
                .should.eql({$nor: [{$and: [{status: 'draft'}, {featured: true}]}]});
            parse('(page:false+status:draft)+-(featured:true)')
                .should.eql({$and: [{$and: [{page: false}, {status: 'draft'}]}, {$nor: [{featured: true}]}]});
        });

        it('negates exactly the filter it wraps, so a stored filter can be wrapped and left out', function () {
            const filters = [
                'status:paid',
                'status:paid+labels.slug:vip',
                'status:paid,labels.slug:vip+tier:gold',
                '(status:paid,labels.slug:vip)+tier:gold',
                'tag:[news,photo]+tag:[a+b]+title:~^\'Gh\'',
                'status:paid+-(labels.slug:vip,email:-null)',
                'last_seen_at:>now-30d'
            ];

            filters.forEach((filter) => {
                const options = {preserveRelativeDates: true};
                const parsed = parse(filter, options);

                parse(`-(${filter})`, options).should.eql({$nor: [parsed]}, filter);
                parse(`newsletters.slug:weekly+-(${filter})`, options)
                    .should.eql({$and: [{'newsletters.slug': 'weekly'}, {$nor: [parsed]}]}, filter);
            });
        });

        it('ignores whitespace between the minus and the bracket', function () {
            parse('- (status:draft)').should.eql(parse('-(status:draft)'));
            parse('featured:true + - ( status:draft )').should.eql(parse('featured:true+-(status:draft)'));
        });

        it('parses the values a group can hold', function () {
            parse('-(tag:[news,photo]+title:~\'ghost\'+count:>=5+image:null+published_at:>now-7d)', {preserveRelativeDates: true})
                .should.eql({$nor: [{$and: [
                    {tag: {$in: ['news', 'photo']}},
                    {title: {$regex: /ghost/i}},
                    {count: {$gte: 5}},
                    {image: null},
                    {published_at: {$gt: {$relativeDate: {op: 'sub', amount: 7, unit: 'days'}}}}
                ]}]});
            parse('-(tag:-news+tag:-[photo,video]+title:-~\'ghost\')')
                .should.eql({$nor: [{$and: [
                    {tag: {$ne: 'news'}},
                    {tag: {$nin: ['photo', 'video']}},
                    {title: {$not: /ghost/i}}
                ]}]});
        });

        it('expands aliases inside a negated group', function () {
            parse('-(tag:news)', {aliases: {tag: 'tags.slug'}})
                .should.eql({$nor: [{'tags.slug': 'news'}]});
        });

        it('still rejects a minus anywhere but directly before a group', function () {
            ['--(status:draft)', '-status:draft', 'status:-(draft)', 'status:draft-(featured:true)', 'status:\'draft\'-(featured:true)', '-()', '-(status:draft', '-'].forEach((filter) => {
                (function () {
                    parse(filter);
                }).should.throw(/^Query Error: /, filter);
            });
        });
    });

    describe('complex examples', function () {
        it('Many expressions', function () {
            parse('tag:photo+featured:true,tag.count:>5').should.eql({
                $or: [
                    {$and: [{tag: 'photo'}, {featured: true}]},
                    {'tag.count': {$gt: 5}}
                ]
            });

            parse('tag:photo+image:-null,tag.count:>5').should.eql({
                $or: [
                    {$and: [{tag: 'photo'}, {image: {$ne: null}}]},
                    {'tag.count': {$gt: 5}}
                ]
            });
        });

        describe('Logical Groups', function () {
            describe('$or', function () {
                it('ungrouped version', function () {
                    parse('author:-joe,tag:photo,image:-null,featured:true').should.eql(
                        {$or: [
                            {author: {$ne: 'joe'}},
                            {tag: 'photo'},
                            {image: {$ne: null}},
                            {featured: true}
                        ]}
                    );
                });

                it('RIGHT grouped version', function () {
                    parse('author:-joe,(tag:photo,image:-null,featured:true)').should.eql(
                        {$or: [
                            {author: {$ne: 'joe'}},
                            {$or: [
                                {tag: 'photo'},
                                {image: {$ne: null}},
                                {featured: true}
                            ]}
                        ]}
                    );
                });

                it('LEFT grouped version', function () {
                    parse('(tag:photo,image:-null,featured:true),author:-joe').should.eql(
                        {$or: [
                            {$or: [
                                {tag: 'photo'},
                                {image: {$ne: null}},
                                {featured: true}
                            ]},
                            {author: {$ne: 'joe'}}
                        ]}
                    );
                });
            });

            describe('$and', function () {
                it('ungrouped version', function () {
                    parse('author:-joe+tag:photo+image:-null+featured:true').should.eql(
                        {$and: [
                            {author: {$ne: 'joe'}},
                            {tag: 'photo'},
                            {image: {$ne: null}},
                            {featured: true}
                        ]}
                    );
                });

                it('RIGHT grouped version', function () {
                    parse('author:-joe+(tag:photo+image:-null+featured:true)').should.eql(
                        {$and: [
                            {author: {$ne: 'joe'}},
                            {$and: [
                                {tag: 'photo'},
                                {image: {$ne: null}},
                                {featured: true}
                            ]}
                        ]}
                    );
                });

                it('LEFT grouped version', function () {
                    parse('(tag:photo+image:-null+featured:true)+author:-joe').should.eql(
                        {$and: [
                            {$and: [
                                {tag: 'photo'},
                                {image: {$ne: null}},
                                {featured: true}
                            ]},
                            {author: {$ne: 'joe'}}
                        ]}
                    );
                });
            });

            describe('$or with $and group', function () {
                it('ungrouped version', function () {
                    parse('author:-joe,tag:photo+image:-null+featured:true').should.eql(
                        {$or: [
                            {author: {$ne: 'joe'}},
                            {$and: [
                                {tag: 'photo'},
                                {image: {$ne: null}},
                                {featured: true}
                            ]}
                        ]}
                    );
                });

                it('RIGHT grouped version', function () {
                    parse('author:-joe,(tag:photo+image:-null+featured:true)').should.eql(
                        {$or: [
                            {author: {$ne: 'joe'}},
                            {$and: [
                                {tag: 'photo'},
                                {image: {$ne: null}},
                                {featured: true}
                            ]}
                        ]}
                    );
                });

                it('LEFT grouped version', function () {
                    parse('(tag:photo+image:-null+featured:true),author:-joe').should.eql(
                        {$or: [
                            {$and: [
                                {tag: 'photo'},
                                {image: {$ne: null}},
                                {featured: true}
                            ]},
                            {author: {$ne: 'joe'}}
                        ]}
                    );
                });
            });

            describe('$and with $or group', function () {
                it('ungrouped version', function () {
                    parse('author:-joe+tag:photo,image:-null,featured:true').should.eql(
                        {$or: [
                            {$and: [
                                {author: {$ne: 'joe'}},
                                {tag: 'photo'}
                            ]},
                            {image: {$ne: null}},
                            {featured: true}
                        ]}
                    );
                });

                it('RIGHT grouped version', function () {
                    parse('author:-joe+(tag:photo,image:-null,featured:true)').should.eql(
                        {$and: [
                            {author: {$ne: 'joe'}},
                            {$or: [
                                {tag: 'photo'},
                                {image: {$ne: null}},
                                {featured: true}
                            ]}
                        ]}
                    );
                });

                it('LEFT grouped version', function () {
                    parse('(tag:photo,image:-null,featured:true)+author:-joe').should.eql(
                        {$and: [
                            {$or: [
                                {tag: 'photo'},
                                {image: {$ne: null}},
                                {featured: true}
                            ]},
                            {author: {$ne: 'joe'}}
                        ]}
                    );
                });
            });

            describe('combo', function () {
                it('RIGHT grouped version', function () {
                    parse(
                        'name:sample,(name:-sample+created_at:<=\'2016-03-03\'),(name:-sample+(created_at:\'2016-03-03\',created_at:\'2016-03-04\'))'
                    ).should.eql(
                        {$or: [
                            {name: 'sample'},
                            {$and: [
                                {name: {$ne: 'sample'}},
                                {created_at: {$lte: '2016-03-03'}}
                            ]},
                            {$and: [
                                {name: {$ne: 'sample'}},
                                {$or: [
                                    {created_at: '2016-03-03'},
                                    {created_at: '2016-03-04'}
                                ]}
                            ]}
                        ]}
                    );
                });

                it('LEFT grouped version', function () {
                    parse(
                        '(name:-sample,(created_at:\'2016-03-03\',created_at:\'2016-03-04\')),(name:-sample+created_at:<=\'2016-03-03\'),name:sample'
                    ).should.eql(
                        {$or: [
                            {$or: [
                                {name: {$ne: 'sample'}},
                                {$or: [
                                    {created_at: '2016-03-03'},
                                    {created_at: '2016-03-04'}
                                ]}
                            ]},
                            {$and: [
                                {name: {$ne: 'sample'}},
                                {created_at: {$lte: '2016-03-03'}}
                            ]},
                            {name: 'sample'}
                        ]}
                    );
                });
            });
        });

        it('in expressions', function () {
            parse('author:-joe+tag:[photo,video]').should.eql(
                {$and: [
                    {author: {$ne: 'joe'}},
                    {tag: {$in: ['photo', 'video']}}
                ]}
            );

            parse('author:-joe+tag:-[photo,video,audio]').should.eql(
                {$and: [
                    {author: {$ne: 'joe'}},
                    {tag: {$nin: ['photo', 'video', 'audio']}}
                ]}
            );

            parse('author:-joe+tag:[photo,video,magic,\'audio\']+post.count:>5+post.count:<100').should.eql(
                {$and: [
                    {author: {$ne: 'joe'}},
                    {tag: {$in: ['photo', 'video', 'magic', 'audio']}},
                    {'post.count': {$gt: 5}},
                    {'post.count': {$lt: 100}}
                ]}
            );
        });
    });

    describe('whitespace rules', function () {
        it('will ignore whitespace in expressions', function () {
            parse('count: -5').should.eql(parse('count:-5'));
            parse('author: -joe + tag: [photo, video]').should.eql(parse('author:-joe+tag:[photo,video]'));
        });

        it('will not ignore whitespace in Strings', function () {
            parse('author:\'Hello World\'').should.not.eql(parse('author:\'HelloWorld\''));
        });
    });

    describe('invalid expressions', function () {
        it('CANNOT parse characters outside of a STRING value', function () {
            (function () {
                parse('tag:\'My Tag\'-');
            }).should.throw(parserError);
        });

        it('CANNOT parse property - operator - value in wrong order', function () {
            (function () {
                parse('\'My Tag\':tag');
            }).should.throw(parserError);
            (function () {
                parse('5>:tag');
            }).should.throw(parserError);
        });

        it('CANNOT parse combination without filter expression', function () {
            (function () {
                parse('count:3+');
            }).should.throw(parserError);
            (function () {
                parse(',count:3');
            }).should.throw(parserError);
        });

        it('CANNOT parse incomplete group', function () {
            (function () {
                parse('id:5,(count:3');
            }).should.throw(parserError);
            (function () {
                parse('count:3)');
            }).should.throw(parserError);
            (function () {
                parse('id:5(count:3)');
            }).should.throw(parserError);
        });

        it('CANNOT parse invalid IN expression', function () {
            // NOTE: `id:[test+ing]` is no longer invalid — `+` inside a value list
            // is now the ALL OF operator ({$all: [...]}), covered above.
            (function () {
                parse('id:[test');
            }).should.throw(parserError);
            (function () {
                parse('id:test,ing]');
            }).should.throw(parserError);
        });
    });

    describe('Aliases', function () {
        it('can handle empty aliases', function () {
            parse('tag:getting-started', {aliases: {}})
                .should.eql({tag: 'getting-started'});
        });

        it('can expand a field alias', function () {
            parse('tag:getting-started', {aliases: {tag: 'tags.slug'}})
                .should.eql({'tags.slug': 'getting-started'});
        });

        it('can expand multiple field aliases', function () {
            parse('tag:getting-started+author:joe', {aliases: {tag: 'tags.slug', author: 'authors.slug'}})
                .should.eql({$and: [{'tags.slug': 'getting-started'}, {'authors.slug': 'joe'}]});
        });
    });

    describe('Relative dates', function () {
        describe('relDateToAbsolute is called correctly', function () {
            let relDateToAbsoluteStub;

            beforeEach(function () {
                relDateToAbsoluteStub = sinon.stub(scope, 'relDateToAbsolute');
            });

            afterEach(function () {
                sinon.restore();
            });

            it('last_seen_at:>=now-2d', function () {
                parse('last_seen_at:>=now-2d');
                sinon.assert.calledWithExactly(relDateToAbsoluteStub, 'sub', '2', 'd');
            });

            it('last_seen_at:>=now+365d', function () {
                parse('last_seen_at:<=now+365d');

                sinon.assert.calledWithExactly(relDateToAbsoluteStub, 'add', '365', 'd');
            });

            it('last_seen_at:>=now-12w', function () {
                parse('last_seen_at:>=now-12w');
                sinon.assert.calledWithExactly(relDateToAbsoluteStub, 'sub', '12', 'w');
            });

            it('last_seen_at:>=now+2M', function () {
                parse('last_seen_at:<=now+2M');

                sinon.assert.calledWithExactly(relDateToAbsoluteStub, 'add', '2', 'M');
            });

            it('last_seen_at:>=now-2y', function () {
                parse('last_seen_at:>=now-2y');
                sinon.assert.calledWithExactly(relDateToAbsoluteStub, 'sub', '2', 'y');
            });

            it('last_seen_at:>=now+2h', function () {
                parse('last_seen_at:<=now+2h');

                sinon.assert.calledWithExactly(relDateToAbsoluteStub, 'add', '2', 'h');
            });

            it('last_seen_at:>=now+2m', function () {
                parse('last_seen_at:<=now+2m');

                sinon.assert.calledWithExactly(relDateToAbsoluteStub, 'add', '2', 'm');
            });

            it('last_seen_at:>=now+2s', function () {
                parse('last_seen_at:<=now+2s');

                sinon.assert.calledWithExactly(relDateToAbsoluteStub, 'add', '2', 's');
            });
        });

        describe('call to relDateToAbsolute results in the correct date format', function () {
            let relDateToAbsoluteSpy;

            beforeEach(function () {
                // spy lets requests through
                relDateToAbsoluteSpy = sinon.spy(scope, 'relDateToAbsolute');
            });

            afterEach(function () {
                sinon.restore();
            });

            it('can expand a relative date into an absolute date', function () {
                // This test proves that the date is in the right format, but not that it is the right date
                const subRes = parse('last_seen_at:>=now-2d');
                subRes.should.be.an.Object().with.property('last_seen_at');
                subRes.last_seen_at.should.be.an.Object().with.property('$gte');
                subRes.last_seen_at.$gte.should.match(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);

                const addRes = parse('last_seen_at:<=now+2d');
                addRes.should.be.an.Object().with.property('last_seen_at');
                addRes.last_seen_at.should.be.an.Object().with.property('$lte');
                addRes.last_seen_at.$lte.should.match(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);

                sinon.assert.calledTwice(relDateToAbsoluteSpy);
            });
        });

        describe('preserveRelativeDates option', function () {
            it('emits a tagged $relativeDate value instead of an absolute date when enabled', function () {
                parse('last_seen_at:>=now-7d', {preserveRelativeDates: true}).should.eql({
                    last_seen_at: {$gte: {$relativeDate: {op: 'sub', amount: 7, unit: 'days'}}}
                });

                parse('last_seen_at:<=now+14d', {preserveRelativeDates: true}).should.eql({
                    last_seen_at: {$lte: {$relativeDate: {op: 'add', amount: 14, unit: 'days'}}}
                });
            });

            it('preserves relative dates inside grouped/compound expressions', function () {
                parse('(label:vip+created_at:>=now-30d)', {preserveRelativeDates: true}).should.eql({
                    $and: [
                        {label: 'vip'},
                        {created_at: {$gte: {$relativeDate: {op: 'sub', amount: 30, unit: 'days'}}}}
                    ]
                });

                parse('created_at:>=now-7d,status:paid', {preserveRelativeDates: true}).should.eql({
                    $or: [
                        {created_at: {$gte: {$relativeDate: {op: 'sub', amount: 7, unit: 'days'}}}},
                        {status: 'paid'}
                    ]
                });
            });

            it('leaves absolute dates untouched when enabled', function () {
                parse('created_at:>=\'2024-01-01\'', {preserveRelativeDates: true}).should.eql({
                    created_at: {$gte: '2024-01-01'}
                });
            });

            it('preserves the same units the lexer recognises', function () {
                const intervals = [
                    ['d', 'days'],
                    ['w', 'weeks'],
                    ['M', 'months'],
                    ['y', 'years'],
                    ['h', 'hours'],
                    ['m', 'minutes'],
                    ['s', 'seconds']
                ];

                intervals.forEach(function ([short, long]) {
                    parse(`last_seen_at:>=now-2${short}`, {preserveRelativeDates: true}).should.eql({
                        last_seen_at: {$gte: {$relativeDate: {op: 'sub', amount: 2, unit: long}}}
                    });
                });
            });

            it('does not affect later parses that omit the option', function () {
                parse('last_seen_at:>=now-7d', {preserveRelativeDates: true}).should.eql({
                    last_seen_at: {$gte: {$relativeDate: {op: 'sub', amount: 7, unit: 'days'}}}
                });

                const followUp = parse('last_seen_at:>=now-7d');
                followUp.should.be.an.Object().with.property('last_seen_at');
                followUp.last_seen_at.should.have.property('$gte');
                followUp.last_seen_at.$gte.should.match(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
            });
        });

        describe('Single character literals', function () {
            it('can handle single character literals', function () {
                parse('name:a').should.eql({name: 'a'});
            });

            it('can handle a single character literal before a comma or a closing bracket', function () {
                parse('name:a,name:b').should.eql({$or: [{name: 'a'}, {name: 'b'}]});
                parse('(name:a)').should.eql({name: 'a'});
                parse('(name:a)+page:false').should.eql({$and: [{name: 'a'}, {page: false}]});
                parse('name:[a,b]').should.eql({name: {$in: ['a', 'b']}});
                parse('name:-[a]').should.eql({name: {$nin: ['a']}});
            });

            it('can handle a single character literal that is not a letter', function () {
                parse('name:_').should.eql({name: '_'});
                parse('name:é').should.eql({name: 'é'});
                parse('(name:猫)+page:false').should.eql({$and: [{name: '猫'}, {page: false}]});
                parse('name:[_,é]').should.eql({name: {$in: ['_', 'é']}});
            });
        });
    });
});
