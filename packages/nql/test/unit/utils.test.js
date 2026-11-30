const utils = require('../../lib/utils');

describe('Utils', function () {
    describe('Expand filters', function () {
        it('should not fail when no expansions provided', function () {
            utils.expandFilters({status: 'draft'}).should.eql({status: 'draft'});
        });

        it('should substitute single alias without expansion', function () {
            const mongoJSON = {primary_tag: 'en'};
            const expansions = [{
                key: 'primary_tag',
                replacement: 'tags.slug'
            }];

            const output = {'tags.slug': 'en'};

            utils.expandFilters(mongoJSON, expansions).should.eql(output);
        });

        it('should substitute single alias', function () {
            const filter = {primary_tag: 'en'};
            const expansions = [{
                key: 'primary_tag',
                replacement: 'tags.slug',
                expansion: `posts_tags.order:0`
            }];

            const processed = {$and: [
                {'tags.slug': 'en'},
                {'posts_tags.order': 0}
            ]};

            utils.expandFilters(filter, expansions).should.eql(processed);
        });

        it('should substitute single alias with multiple expansions', function () {
            const filter = {primary_tag: 'en'};
            const expansions = [{
                key: 'primary_tag',
                replacement: 'tags.slug',
                expansion: 'posts_tags.order:0+tags.visibility:public'
            }];

            const processed = {$and: [
                {'tags.slug': 'en'},
                {'posts_tags.order': 0},
                {'tags.visibility': 'public'}
            ]};

            utils.expandFilters(filter, expansions).should.eql(processed);
        });

        describe('a negation of a key whose expansion adds conditions', function () {
            const expansions = [
                {key: 'primary_tag', replacement: 'tags.slug', expansion: 'posts_tags.sort_order:0+tags.visibility:public'},
                {key: 'tag', replacement: 'tags.slug'}
            ];
            const primaryTag = slug => ({$and: [
                {'tags.slug': slug},
                {'posts_tags.sort_order': 0},
                {'tags.visibility': 'public'}
            ]});

            it('expands to the negated group of what it denies', function () {
                utils.expandFilters({primary_tag: {$ne: 'en'}}, expansions).should.eql({$nor: [primaryTag('en')]});
                utils.expandFilters({primary_tag: {$nin: ['en', 'de']}}, expansions).should.eql({$nor: [primaryTag({$in: ['en', 'de']})]});
                utils.expandFilters({primary_tag: {$not: /en/i}}, expansions).should.eql({$nor: [primaryTag({$regex: /en/i})]});
            });

            it('expands in place when it names null, which says the key has a value', function () {
                utils.expandFilters({primary_tag: {$ne: null}}, expansions).should.eql({$and: [
                    {'tags.slug': {$ne: null}},
                    {'posts_tags.sort_order': 0},
                    {'tags.visibility': 'public'}
                ]});
                utils.expandFilters({primary_tag: {$nin: [null, 'en']}}, expansions).should.eql({$and: [
                    {'tags.slug': {$nin: [null, 'en']}},
                    {'posts_tags.sort_order': 0},
                    {'tags.visibility': 'public'}
                ]});
            });

            it('expands in place when it has more than one operator', function () {
                utils.expandFilters({primary_tag: {$ne: 'en', $regex: /e/}}, expansions).should.eql({$and: [
                    {'tags.slug': {$ne: 'en', $regex: /e/}},
                    {'posts_tags.sort_order': 0},
                    {'tags.visibility': 'public'}
                ]});
            });

            it('leaves a key that only stands for another key to expand in place', function () {
                utils.expandFilters({tag: {$ne: 'en'}}, expansions).should.eql({'tags.slug': {$ne: 'en'}});
            });
        });
    });

    describe('Parse expansions', function () {
        it('should transform single expansion', function () {
            const input = [
                {
                    key: 'primary_authors',
                    replacement: 'users',
                    expansion: 'order:0'
                }
            ];
            const output = [
                {
                    key: 'primary_authors',
                    replacement: 'users',
                    expansion: {order: 0}
                }
            ];

            utils.parseExpansions(input).should.eql(output);
            input.should.eql(input); // input should not be mutated
        });

        it('should transform multiple expansions', function () {
            const input = [
                {
                    key: 'primary_authors',
                    replacement: 'users',
                    expansion: 'order:0'
                },
                {
                    key: 'primary_tags',
                    replacement: 'tags',
                    expansion: 'order:0'
                }
            ];
            const output = [
                {
                    key: 'primary_authors',
                    replacement: 'users',
                    expansion: {order: 0}
                },
                {
                    key: 'primary_tags',
                    replacement: 'tags',
                    expansion: {order: 0}
                }
            ];

            utils.parseExpansions(input).should.eql(output);
            input.should.eql(input); // input should not be mutated
        });

        it('should combine $ne filters', function () {
            const input = {
                $and: [
                    {tag: {$ne: 'hash-secondary_feature_1'}},
                    {tag: {$ne: 'hash-secondary_feature_2'}}
                ]
            };
            const output = {
                tag: {$nin: ['hash-secondary_feature_1', 'hash-secondary_feature_2']}
            };

            utils.combineNeFilters(input).should.eql(output);
        });

        it('should not combine $ne filters when there is only one', function () {
            const input = {
                $and: [
                    {tag: {$ne: 'hash-secondary_feature_1'}}
                ]
            };

            utils.combineNeFilters(input).should.eql(input);
        });

        it('should not combine $ne filters when there are multiple keys with only one filter', function () {
            const input = {
                $and: [
                    {id: {$ne: '8d2ofjoijsd9s09dc'}},
                    {tag: {$ne: 'hash-secondary_feature_2'}}
                ]
            };

            utils.combineNeFilters(input).should.eql(input);
        });

        it('should not combine $ne filters with $eq filters', function () {
            const input = {
                $and: [
                    {tag: {$ne: '8d2ofjoijsd9s09dc'}},
                    {tag: 'hash-secondary_feature_2'}
                ]
            };

            utils.combineNeFilters(input).should.eql(input);
        });

        it('does not yet combine groups', function () {
            const input = {
                $and: [
                    {tag: {$ne: 'tag1'}},
                    {
                        $and: [
                            {tag: {$ne: 'tag2'}},
                            {tag: {$ne: 'tag3'}}
                        ]
                    }
                ]
            };

            utils.combineNeFilters(input).should.eql(input);
        });

        it('should combine $ne filters in nested $and', function () {
            const input = {
                $and: [
                    {tag: {$ne: 'tag1'}},
                    {tag: {$ne: 'tag2'}}
                ]
            };
            const output = {
                tag: {$nin: ['tag1', 'tag2']}
            };

            utils.combineNeFilters(input).should.eql(output);
        });

        it('keeps a key beside the $and when combining leaves it one filter', function () {
            const input = {
                $and: [
                    {tag: {$ne: 'tag1'}},
                    {tag: {$ne: 'tag2'}}
                ],
                featured: true
            };
            const output = {
                $and: [
                    {tag: {$nin: ['tag1', 'tag2']}}
                ],
                featured: true
            };

            utils.combineNeFilters(input).should.eql(output);
        });

        it('keeps the combined $nin in the $and with the filters beside it', function () {
            const input = {
                $and: [
                    {tag: {$ne: 'tag1'}},
                    {featured: true},
                    {tag: {$ne: 'tag2'}}
                ]
            };
            const output = {
                $and: [
                    {tag: {$nin: ['tag1', 'tag2']}},
                    {featured: true}
                ]
            };

            utils.combineNeFilters(input).should.eql(output);
        });
    });

    describe('Expand all filters', function () {
        it('expands a lone $all into an $and of equality clauses', function () {
            utils.expandAllFilters({label: {$all: ['vip', 'alpha']}}).should.eql({
                $and: [
                    {label: 'vip'},
                    {label: 'alpha'}
                ]
            });
        });

        it('leaves $in and scalar filters untouched', function () {
            utils.expandAllFilters({label: {$in: ['vip', 'alpha']}}).should.eql({label: {$in: ['vip', 'alpha']}});
            utils.expandAllFilters({status: 'paid'}).should.eql({status: 'paid'});
        });

        it('expands $all nested inside $and alongside other conditions', function () {
            const input = {
                $and: [
                    {label: {$all: ['vip', 'alpha']}},
                    {status: 'paid'}
                ]
            };
            const output = {
                $and: [
                    {$and: [{label: 'vip'}, {label: 'alpha'}]},
                    {status: 'paid'}
                ]
            };

            utils.expandAllFilters(input).should.eql(output);
        });

        it('expands $all nested inside $or', function () {
            const input = {
                $or: [
                    {label: {$all: ['vip', 'alpha']}},
                    {status: 'free'}
                ]
            };
            const output = {
                $or: [
                    {$and: [{label: 'vip'}, {label: 'alpha'}]},
                    {status: 'free'}
                ]
            };

            utils.expandAllFilters(input).should.eql(output);
        });
    });
});
