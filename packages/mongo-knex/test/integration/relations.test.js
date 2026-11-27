const _ = require('lodash');
const utils = require('../utils');
const knex = utils.db.client;

const convertor = require('../../lib/convertor');

/* eslint-disable no-console*/

// @TODO: the config object is not designed yet.
const makeQuery = (mongoJSON) => {
    const query = convertor(knex('posts'), mongoJSON, {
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
            },
            posts_meta: {
                tableName: 'posts_meta',
                type: 'oneToOne',
                joinFrom: 'post_id'
            },
            comments: {
                tableName: 'comments',
                type: 'manyToMany',
                joinTable: 'posts_comments',
                joinFrom: 'post_id',
                joinTo: 'comment_id',
                joinToForeign: 'comment_provider_id'
            },
            // A second relation through posts_tags, after tags, so a condition on posts_tags
            // with no relation beside it is built through tags
            topics: {
                tableName: 'tags',
                tableNameAs: 'topics',
                type: 'manyToMany',
                joinTable: 'posts_tags',
                joinFrom: 'post_id',
                joinTo: 'tag_id'
            },
            tag_count: {
                type: 'aggregate',
                aggregate: {fn: 'count', column: 'posts_tags.tag_id'},
                tableName: 'posts_tags',
                joinFrom: 'post_id'
            },
            public_tag_count: {
                type: 'aggregate',
                aggregate: {fn: 'countDistinct', column: 'posts_tags.tag_id'},
                tableName: 'posts_tags',
                joinFrom: 'post_id',
                joins: [{tableName: 'tags', from: 'id', to: 'tag_id'}],
                wheres: {'tags.visibility': 'public'}
            },
            aliased_public_tag_count: {
                type: 'aggregate',
                aggregate: {fn: 'countDistinct', column: 'pt.tag_id'},
                tableName: 'posts_tags',
                tableNameAs: 'pt',
                joinFrom: 'post_id',
                joins: [{tableName: 'tags', tableNameAs: 't', from: 'id', to: 'tag_id'}],
                wheres: {'t.visibility': 'public'}
            },
            author_count: {
                type: 'aggregate',
                aggregate: {fn: 'countDistinct', column: 'posts_authors.author_id'},
                tableName: 'posts_authors',
                joinFrom: 'post_id'
            },
            tag_sort_order_total: {
                type: 'aggregate',
                aggregate: {fn: 'sum', column: 'posts_tags.sort_order'},
                tableName: 'posts_tags',
                joinFrom: 'post_id'
            }
        }
    });

    query.orderBy('id', 'ASC');

    return query;
};

// Integration tests build a test database and
// check that we get the exact data we expect from each query
describe('Relations', function () {
    before(async function () {
        await utils.db.teardown()();
        await utils.db.setup()();
    });
    after(utils.db.teardown());

    describe('Many-to-Many', function () {
        before(utils.db.init('many-to-many'));

        describe('joinToForeign', function () {
            it('Allows you to join an a customer foreign key in the resulting row', function () {
                const mongoJSON = {
                    'comments.content': 'Hello, world'
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(1);
                        result.should.matchIds([1]);
                    });
            });
        });

        describe('EQUALS $eq', function () {
            it('tags.slug equals "animal"', function () {
                const mongoJSON = {
                    'tags.slug': 'animal'
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(3);
                        result.should.matchIds([2, 4, 6]);
                    });
            });

            // A regex (contains/startsWith/endsWith) on a related column compiles to
            // LIKE. Executed here because the base converter emitted invalid SQL for
            // this shape (a stringified RegExp) and matched nothing - a real, shipped
            // NQL filter shape (e.g. `tags.slug:~'ani'`), so the fix is pinned end to end.
            it('matches a related column by a startsWith regex', function () {
                return makeQuery({'tags.slug': {$regex: /^ani/}})
                    .select()
                    .then(result => result.should.matchIds([2, 4, 6]));
            });

            it('tags.visibility equals "internal"', function () {
                const mongoJSON = {
                    'tags.visibility': 'internal'
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(1);
                        result.should.matchIds([8]);
                    });
            });
        });

        describe('NEGATION $ne', function () {
            // should return posts without tags
            // if a post has more than 1 tag, if one tag is animal, do not return
            it('tags.slug is NOT "animal"', function () {
                const mongoJSON = {
                    'tags.slug': {
                        $ne: 'animal'
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(5);
                        result.should.matchIds([1, 3, 5, 7, 8]);
                    });
            });

            it('tags.visibility is NOT "public"', function () {
                const mongoJSON = {
                    'tags.visibility': {
                        $ne: 'public'
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(2);
                        result.should.matchIds([7, 8]);
                    });
            });
        });

        describe('COMPARISONS $gt / $gte / $lt / $lte', function () {
            it('tags.created_at is > 2015-06-21', function () {
                const mongoJSON = {'tags.created_at': {
                    $gt: '2015-06-21'
                }};

                const query = makeQuery(mongoJSON);

                return query
                    .then((result) => {
                        result.length.should.eql(1);
                        result.should.matchIds([8]);
                    });
            });

            it('tags.created_at is >= 2015-06-21', function () {
                const mongoJSON = {'tags.created_at': {
                    $gte: '2015-06-21'
                }};

                const query = makeQuery(mongoJSON);

                return query
                    .then((result) => {
                        result.length.should.eql(2);
                        result.should.matchIds([3, 8]);
                    });
            });

            it('tags.created_at is < 2015-01-02', function () {
                const mongoJSON = {'tags.created_at': {
                    $lt: '2015-01-02'
                }};

                const query = makeQuery(mongoJSON);

                return query
                    .then((result) => {
                        result.length.should.eql(4);
                        result.should.matchIds([1, 4, 5, 6]);
                    });
            });

            it('tags.created_at is <= 2015-01-02', function () {
                const mongoJSON = {'tags.created_at': {
                    $lte: '2015-01-02'
                }};

                const query = makeQuery(mongoJSON);

                return query
                    .then((result) => {
                        result.length.should.eql(5);
                        result.should.matchIds([1, 2, 4, 5, 6]);
                    });
            });
        });

        describe('AND $and', function () {
            it('tags.slug is animal and classic', function () {
                const mongoJSON = {
                    $and: [
                        {
                            'tags.slug': 'animal'
                        },
                        {
                            'tags.slug': 'classic'
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(2);
                        result.should.matchIds([4, 6]);
                    });
            });

            it('tags.slug is hash-internal and tags.visibility is private', function () {
                const mongoJSON = {
                    $and: [
                        {
                            'tags.slug': 'hash-internal'
                        },
                        {
                            'tags.visibility': 'internal'
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(1);
                        result.should.matchIds([8]);
                    });
            });

            it('tags.slug is animal and tags.slug NOT in [classic]', function () {
                const mongoJSON = {
                    $and: [
                        {
                            'tags.slug': 'animal'
                        },
                        {
                            'tags.slug': {
                                $nin: ['classic']
                            }
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(1);
                        result.should.matchIds([2]);
                    });
            });

            it('tags.slug is animal and sort_order is 0', function () {
                const mongoJSON = {
                    $and: [
                        {
                            'tags.slug': 'animal'
                        },
                        {
                            'posts_tags.sort_order': 0
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(1);
                        result.should.matchIds([2]);
                    });
            });

            it('(tags.slug is animal and sort_order is 0) and tags.visibility=public', function () {
                const mongoJSON = {
                    $and: [
                        {
                            $and: [
                                {
                                    'tags.slug': 'animal'
                                },
                                {
                                    'posts_tags.sort_order': 0
                                }
                            ]
                        },
                        {
                            'tags.visibility': 'public'
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(1);
                        result.should.matchIds([2]);
                    });
            });

            it('tags.slug is animal and sort_order is 0 and tags.visibility=public', function () {
                const mongoJSON = {
                    $and: [
                        {
                            'tags.slug': 'animal'
                        },
                        {
                            'posts_tags.sort_order': 0
                        },
                        {
                            'tags.visibility': 'public'
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(1);
                        result.should.matchIds([2]);
                    });
            });

            it('tags.slug is NOT animal and tags.slug is NOT cgi', function () {
                // equivalent to $nin: ['animal', 'cgi']
                const mongoJSON = {
                    $and: [
                        {
                            'tags.slug': {
                                $ne: 'animal'
                            }
                        },
                        {
                            'tags.slug': {
                                $ne: 'cgi'
                            }
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(4);
                        result.should.matchIds([1, 5, 7, 8]);
                    });
            });

            describe('date range on same column with other same-table conditions', function () {
                it('range conditions should stay in same subquery with other same-table conditions ($gte before $lte)', function () {
                    // tags.slug = 'classic' AND tags.created_at >= '2015-01-02' AND tags.created_at <= '2015-06-20'
                    // Classic tag has created_at = 2015-01-01, which does NOT satisfy >= 2015-01-02
                    // So no single tag satisfies all three conditions → 0 results
                    const mongoJSON = {
                        $and: [
                            {
                                'tags.slug': 'classic'
                            },
                            {
                                'tags.created_at': {
                                    $gte: '2015-01-02'
                                }
                            },
                            {
                                'tags.created_at': {
                                    $lte: '2015-06-20'
                                }
                            }
                        ]
                    };

                    const query = makeQuery(mongoJSON);

                    return query
                        .select()
                        .then((result) => {
                            result.should.be.an.Array().with.lengthOf(0);
                        });
                });

                it('range conditions should stay in same subquery with other same-table conditions ($lte before $gte)', function () {
                    // Same filter as above but with date conditions in reversed order
                    // Must produce the same result (0) regardless of order
                    const mongoJSON = {
                        $and: [
                            {
                                'tags.slug': 'classic'
                            },
                            {
                                'tags.created_at': {
                                    $lte: '2015-06-20'
                                }
                            },
                            {
                                'tags.created_at': {
                                    $gte: '2015-01-02'
                                }
                            }
                        ]
                    };

                    const query = makeQuery(mongoJSON);

                    return query
                        .select()
                        .then((result) => {
                            result.should.be.an.Array().with.lengthOf(0);
                        });
                });

                it('range on same column without other conditions should use single subquery', function () {
                    // tags.created_at > '2015-01-01' AND tags.created_at < '2015-01-02'
                    // No tag has created_at strictly between Jan 1 and Jan 2
                    // With separate subqueries, posts 4 & 6 (which have both classic and animal)
                    // would incorrectly match because classic satisfies < Jan 2 and animal satisfies > Jan 1
                    const mongoJSON = {
                        $and: [
                            {
                                'tags.created_at': {
                                    $gt: '2015-01-01'
                                }
                            },
                            {
                                'tags.created_at': {
                                    $lt: '2015-01-02'
                                }
                            }
                        ]
                    };

                    const query = makeQuery(mongoJSON);

                    return query
                        .select()
                        .then((result) => {
                            result.should.be.an.Array().with.lengthOf(0);
                        });
                });

                it('range that matches should return correct results', function () {
                    // tags.slug = 'classic' AND tags.created_at >= '2015-01-01' AND tags.created_at <= '2015-01-01'
                    // Classic tag has created_at = 2015-01-01 which is in range [Jan 1, Jan 1]
                    // Posts with classic tag: 1, 4, 5, 6
                    const mongoJSON = {
                        $and: [
                            {
                                'tags.slug': 'classic'
                            },
                            {
                                'tags.created_at': {
                                    $gte: '2015-01-01'
                                }
                            },
                            {
                                'tags.created_at': {
                                    $lte: '2015-01-01'
                                }
                            }
                        ]
                    };

                    const query = makeQuery(mongoJSON);

                    return query
                        .select()
                        .then((result) => {
                            result.should.be.an.Array().with.lengthOf(4);
                            result.should.matchIds([1, 4, 5, 6]);
                        });
                });
            });

            it('tags.slug NOT equal "classic" and tags.visibility is equal "public"', function () {
                const mongoJSON = {
                    'tags.visibility': 'public',
                    'tags.slug': {
                        $ne: 'classic'
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(2);
                        result.should.matchIds([2, 3]);
                    });
            });

            it('tags.slug NOT IN ["classic"] and tags.visibility is equal "public"', function () {
                const mongoJSON = {
                    'tags.visibility': 'public',
                    'tags.slug': {
                        $nin: ['classic']
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(2);
                        result.should.matchIds([2, 3]);
                    });
            });

            it('(tags.slug NOT  IN "classic" and tags.visibility is equal "public")', function () {
                // this case can be generated with:
                // 'tags.slug:-classic+tags.visibility:public'
                const mongoJSON = {
                    $and: [
                        {
                            'tags.visibility': 'public'
                        },
                        {
                            'tags.slug': {
                                $nin: ['classic']
                            }
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                // NOTE: this query is generating a group, this should be avoided
                // as we can't group negated properties with other, unless those
                // are going through connecting table
                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(2);
                        result.should.matchIds([2, 3]);
                    });
            });

            it('any author is pat and any tag is classic (query on multiple relations)', function () {
                const mongoJSON = {
                    $and: [
                        {
                            'authors.slug': 'pat'
                        },
                        {
                            'tags.slug': 'classic'
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(4);
                        result.should.matchIds([1, 4, 5, 6]);
                    });
            });

            it('first author is pat and first tag is classic (query on multiple relations)', function () {
                const mongoJSON = {
                    $and: [
                        {
                            $and: [
                                {
                                    'tags.slug': 'classic'
                                },
                                {
                                    'posts_tags.sort_order': 0
                                }
                            ]
                        },
                        {
                            $and: [
                                {
                                    'authors.slug': 'pat'
                                },
                                {
                                    'posts_authors.sort_order': 0
                                }
                            ]
                        }
                    ]
                };
                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(3);
                        result.should.matchIds([1, 5, 6]);
                    });
            });

            describe('Multiple conditions applied to the joining table and to the destination table', function () {
                it('tags.slug equals "cgi" and posts_tags.sort_order is 0 and featured is true', function () {
                    // where primary tag is "cgi"
                    const mongoJSON = {
                        $and: [
                            {
                                $and: [
                                    {
                                        'tags.slug': 'cgi'
                                    },
                                    {
                                        'posts_tags.sort_order': 0
                                    }
                                ]

                            },
                            {
                                featured: true
                            }
                        ]
                    };

                    const query = makeQuery(mongoJSON);

                    return query
                        .select()
                        .then((result) => {
                            result.should.be.an.Array().with.lengthOf(1);
                            result.should.matchIds([3]);
                        });
                });

                it('tags.slug equals "animal" and posts_tags.sort_order is 0 and featured is false', function () {
                    // where primary tag is "animal"
                    const mongoJSON = {
                        $and: [
                            {
                                $and: [
                                    {
                                        'tags.slug': 'animal'
                                    },
                                    {
                                        'posts_tags.sort_order': 0
                                    }
                                ]
                            },
                            {
                                featured: false
                            }
                        ]
                    };

                    const query = makeQuery(mongoJSON);

                    return query
                        .select()
                        .then((result) => {
                            result.should.be.an.Array().with.lengthOf(1);
                            result.should.matchIds([2]);
                        });
                });

                it('tags.slug NOT equal "classic" and posts_tags.sort_order is 0 and featured is true', function () {
                    const mongoJSON = {
                        $and: [
                            {
                                $and: [
                                    {
                                        'tags.slug': {
                                            $ne: 'classic'
                                        }
                                    },
                                    {
                                        'posts_tags.sort_order': 0
                                    }
                                ]
                            },
                            {
                                featured: true
                            }
                        ]
                    };

                    const query = makeQuery(mongoJSON);

                    return query
                        .select()
                        .then((result) => {
                            // @NOTE: This should return posts without tags, because a post without tags is not tagged
                            //        with the primary tag "classic".
                            result.should.be.an.Array().with.lengthOf(3);
                            result.should.matchIds([3, 7, 8]);
                        });
                });
            });
        });

        describe('OR $or', function () {
            it('any author is pat or leslie', function () {
                const mongoJSON = {
                    $or: [
                        {
                            'authors.slug': 'leslie'
                        },
                        {
                            'authors.slug': 'pat'
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(7);
                        result.should.matchIds([1, 3, 4, 5, 6, 7, 8]);
                    });
            });

            it('any author is sam or any tag is cgi', function () {
                const mongoJSON = {
                    $or: [
                        {
                            'authors.slug': 'sam'
                        },
                        {
                            'tags.slug': 'cgi'
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(4);
                        result.should.matchIds([2, 3, 4, 8]);
                    });
            });

            it('any author is not pat or any tag is in [animal]', function () {
                const mongoJSON = {
                    $or: [
                        {
                            'authors.slug': {
                                $ne: 'pat'
                            }
                        },
                        {
                            'tags.slug': {
                                $in: ['animal']
                            }
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(4);
                        result.should.matchIds([2, 4, 6, 8]);
                    });
            });

            it('any author is pat or leslie or lots of other do not collide when grouping', function () {
                const mongoJSON = {
                    $or: [
                        {
                            'authors.slug': 'leslie'
                        },
                        {
                            'authors.slug': 'pat'
                        }
                    ]
                };

                _.times(100, (idx) => {
                    const author = {'authors.slug': `author-${idx}`};
                    mongoJSON.$or.push(author);
                });

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(7);
                        result.should.matchIds([1, 3, 4, 5, 6, 7, 8]);
                    });
            });

            describe('Multiple conditions applied to the joining table and to the destination table', function () {
                it('tags.slug equals "animal" and posts_tags.sort_order is 0 OR author_id is 1', function () {
                    const mongoJSON = {
                        $or: [
                            {
                                $and: [
                                    {
                                        'tags.slug': 'animal'
                                    },
                                    {
                                        'posts_tags.sort_order': 0
                                    },
                                    {
                                        featured: false
                                    }
                                ]
                            },
                            {
                                author_id: 1
                            }
                        ]
                    };

                    const query = makeQuery(mongoJSON);

                    return query
                        .select()
                        .then((result) => {
                            result.should.be.an.Array().with.lengthOf(6);
                            result.should.matchIds([1, 2, 3, 5, 6, 7]);
                        });
                });

                it('(tags.slug = animal and sort_order = 0) OR visibility:internal', function () {
                    const mongoJSON = {
                        $or: [
                            {
                                $and: [
                                    {
                                        'tags.slug': 'animal'
                                    },
                                    {
                                        'posts_tags.sort_order': 0
                                    }
                                ]
                            },
                            {
                                'tags.visibility': 'internal'
                            }
                        ]
                    };

                    const query = makeQuery(mongoJSON);

                    return query
                        .select()
                        .then((result) => {
                            result.should.be.an.Array().with.lengthOf(2);
                            result.should.matchIds([2, 8]);
                        });
                });

                it('tags.slug = animal OR sort_order = 0 OR visibility:internal', function () {
                    const mongoJSON = {
                        $or: [
                            {
                                'tags.slug': 'animal'
                            },
                            {
                                'posts_tags.sort_order': 0
                            },
                            {
                                'tags.visibility': 'internal'
                            }
                        ]
                    };

                    const query = makeQuery(mongoJSON);

                    return query
                        .select()
                        .then((result) => {
                            result.should.be.an.Array().with.lengthOf(7);
                            result.should.matchIds([1, 2, 3, 4, 5, 6, 8]);
                        });
                });
            });
        });

        describe('IN $in', function () {
            it('tags.slug IN (animal)', function () {
                const mongoJSON = {
                    'tags.slug': {
                        $in: ['animal']
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(3);
                        result.should.matchIds([2, 4, 6]);
                    });
            });

            it('tags.slug IN (animal, cgi)', function () {
                const mongoJSON = {
                    'tags.slug': {
                        $in: ['animal', 'cgi']
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(4);
                        result.should.matchIds([2, 3, 4, 6]);
                    });
            });

            it('tags.id IN (2,3)', function () {
                const mongoJSON = {
                    'tags.id': {
                        $in: [2, 3]
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(4);
                        result.should.matchIds([2, 3, 4, 6]);
                    });
            });

            it('tags.slug IN (animal) AND featured:true', function () {
                const mongoJSON = {
                    $and: [
                        {
                            'tags.slug': {
                                $in: ['animal']
                            }
                        },
                        {
                            featured: true
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(2);
                        result.should.matchIds([4, 6]);
                    });
            });
        });

        describe('NOT IN $nin', function () {
            it('tags.slug NOT IN (animal)', function () {
                const mongoJSON = {
                    'tags.slug': {
                        $nin: ['animal']
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(5);
                        result.should.matchIds([1, 3, 5, 7, 8]);
                    });
            });

            it('tags.slug NOT IN (animal, cgi)', function () {
                const mongoJSON = {
                    'tags.slug': {
                        $nin: ['animal', 'cgi']
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(4);
                        result.should.matchIds([1, 5, 7, 8]);
                    });
            });

            it('tags.id NOT IN (2,3)', function () {
                const mongoJSON = {
                    'tags.id': {
                        $nin: [2, 3]
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(4);
                        result.should.matchIds([1, 5, 7, 8]);
                    });
            });

            it('tags.slug NOT IN (classic, animal) AND featured:true', function () {
                const mongoJSON = {
                    $and: [
                        {
                            'tags.slug': {
                                $nin: ['classic', 'animal']
                            }
                        },
                        {
                            featured: true
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(3);
                        result.should.matchIds([3, 7, 8]);
                    });
            });
        });
    });

    describe('One-to-One', function () {
        // A $not-wrapped $elemMatch excludes rows that HAVE a matching related row, so
        // it also matches parents with no related row at all — proven here by execution
        // (the NOT IN semantics differ from a positive match, and only real rows show it).
        describe('$not $elemMatch (no matching related row)', function () {
            it('excludes posts whose meta_title matches, keeping the rest', function () {
                return makeQuery({posts_meta: {$not: {$elemMatch: {meta_title: 'Meta of Circle of Life'}}}})
                    .select()
                    .then(result => result.should.matchIds([1, 2, 3, 5, 6, 7, 8]));
            });
        });

        describe('EQUALS $eq', function () {
            it('posts_meta.meta_title equals "Meta of A Whole New World"', function () {
                const mongoJSON = {
                    'posts_meta.meta_title': 'Meta of A Whole New World'
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(1);
                        result[0].title.should.equal('A Whole New World');
                    });
            });
        });

        describe('NEGATION $ne', function () {
            it('posts_meta.meta_title not equal "Meta of A Whole New World"', function () {
                const mongoJSON = {
                    'posts_meta.meta_title': {
                        $ne: 'Meta of A Whole New World'
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        // result should also contain records that do not have meta_title record - null
                        result.should.matchIds([2, 3, 4, 5, 6, 7, 8]);
                        result.forEach((post) => {
                            'A Whole New World'.should.not.equal(post.title);
                        });
                    });
            });

            it('posts_meta.meta_title not equal null', function () {
                const mongoJSON = {
                    'posts_meta.meta_title': {
                        $ne: null
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.matchIds([1, 4, 5]);
                    });
            });

            it('posts_meta.meta_title not equal null and featured is false', function () {
                const mongoJSON = {
                    'posts_meta.meta_title': {
                        $ne: null
                    },
                    featured: false
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.matchIds([1]);
                    });
            });
        });

        describe('COMPARISONS $gt / $gte / $lt / $lte', function () {
            it('posts_meta.like_count is > 10', function () {
                const mongoJSON = {'posts_meta.like_count': {
                    $gt: 10
                }};

                const query = makeQuery(mongoJSON);

                return query
                    .then((result) => {
                        result.length.should.eql(2);
                        result.should.matchIds([4, 5]);
                    });
            });

            it('posts_meta.like_count is >= 10', function () {
                const mongoJSON = {'posts_meta.like_count': {
                    $gte: '10'
                }};

                const query = makeQuery(mongoJSON);

                return query
                    .then((result) => {
                        result.length.should.eql(3);
                        result.should.matchIds([1, 4, 5]);
                    });
            });

            it('posts_meta.like_count is < 42', function () {
                const mongoJSON = {'posts_meta.like_count': {
                    $lt: '42'
                }};

                const query = makeQuery(mongoJSON);

                return query
                    .then((result) => {
                        result.length.should.eql(1);
                        result.should.matchIds([1]);
                    });
            });

            it('posts_meta.like_count is <= 42', function () {
                const mongoJSON = {'posts_meta.like_count': {
                    $lte: '42'
                }};

                const query = makeQuery(mongoJSON);

                return query
                    .then((result) => {
                        result.length.should.eql(3);
                        result.should.matchIds([1, 4, 5]);
                    });
            });
        });

        describe('AND $and', function () {
            it('basic', function () {
                const mongoJSON = {
                    $and: [
                        {
                            'posts_meta.like_count': 42
                        },
                        {
                            'posts_meta.meta_title': 'Meta of Circle of Life'
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(1);
                        result.should.matchIds([4]);
                    });
            });

            it('gruoped and with negated NOT IN statement', function () {
                const mongoJSON = {
                    $and: [
                        {
                            'posts_meta.like_count': 10
                        },
                        {
                            'posts_meta.meta_title': {
                                $nin: ['Meta of Circle of Life']
                            }
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(1);
                        result.should.matchIds([1]);
                    });
            });

            it('grouped and', function () {
                const mongoJSON = {
                    $and: [
                        {
                            'posts_meta.like_count': 42
                        },
                        {
                            'posts.title': 'Circle of Life'
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(1);
                        result.should.matchIds([4]);
                    });
            });

            it('(nested and on joined table with condition on original table', function () {
                const mongoJSON = {
                    $and: [
                        {
                            $and: [
                                {
                                    'posts_meta.like_count': 42
                                },
                                {
                                    'posts_meta.meta_title': 'Meta of Circle of Life'
                                }
                            ]
                        },
                        {
                            'posts.title': 'Circle of Life'
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(1);
                        result.should.matchIds([4]);
                    });
            });

            it('multiple types of fields form parent and join tables', function () {
                const mongoJSON = {
                    $and: [
                        {
                            'posts_meta.meta_title': 'Meta of Circle of Life'
                        },
                        {
                            'posts.image': null
                        },
                        {
                            'posts_meta.like_count': 42
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(1);
                        result.should.matchIds([4]);
                    });
            });

            it('nested negations', function () {
                // equivalent to $nin: ['animal', 'cgi']
                const mongoJSON = {
                    $and: [
                        {
                            'posts_meta.like_count': {
                                $ne: 777
                            }
                        },
                        {
                            'posts_meta.like_count': {
                                $ne: 42
                            }
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(6);
                        result.should.matchIds([1,2,3,6,7,8]);
                    });
            });

            it('grouped negation', function () {
                const mongoJSON = {
                    'posts_meta.like_count': 42,
                    'posts_meta.meta_title': {
                        $ne: 'Meta of Circle of Life'
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(1);
                        result.should.matchIds([5]);
                    });
            });

            it('grouped negation with IN', function () {
                const mongoJSON = {
                    'posts_meta.like_count': 42,
                    'posts_meta.meta_description': {
                        $nin: ['Till we find our place nn the path unwinding in the circle the circle of life.']
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(1);
                        result.should.matchIds([5]);
                    });
            });
        });

        describe('OR $or', function () {
            it('basic case', function () {
                const mongoJSON = {
                    $or: [
                        {
                            'posts_meta.meta_title': 'Meta of Circle of Life'
                        },
                        {
                            'posts_meta.meta_title': 'Meta of Be Our Guest'
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(2);
                        result.should.matchIds([4, 5]);
                    });
            });

            it('different fields', function () {
                const mongoJSON = {
                    $or: [
                        {
                            'posts_meta.meta_title': 'Meta of Circle of Life'
                        },
                        {
                            'posts_meta.like_count': 10
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(2);
                        result.should.matchIds([1, 4]);
                    });
            });

            it('not equal and in grouping', function () {
                const mongoJSON = {
                    $or: [
                        {
                            'posts_meta.like_count': {
                                $ne: 42
                            }
                        },
                        {
                            'posts_meta.meta_description': {
                                $in: [null]
                            }
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(6);
                        result.should.matchIds([1, 2, 3, 6, 7, 8]);
                    });
            });

            it('any author is pat or leslie or lots of other do not collide when grouping', function () {
                const mongoJSON = {
                    $or: [
                        {
                            'posts_meta.meta_title': 'Meta of Circle of Life'
                        },
                        {
                            'posts_meta.meta_title': 'Meta of A Whole New World'
                        }
                    ]
                };

                _.times(100, (idx) => {
                    const condition = {'posts_meta.meta_title': `meta-title-${idx}`};
                    mongoJSON.$or.push(condition);
                });

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(2);
                        result.should.matchIds([1, 4]);
                    });
            });

            describe('Multiple conditions applied to the joining table and to the destination table', function () {
                it('tags.slug equals "animal" and posts_tags.sort_order is 0 OR author_id is 1', function () {
                    const mongoJSON = {
                        $or: [
                            {
                                $and: [
                                    {
                                        'posts_meta.meta_title': 'Meta of Be Our Guest'
                                    },
                                    {
                                        'posts_meta.like_count': 42
                                    }
                                ]
                            },
                            {
                                featured: false
                            }
                        ]
                    };

                    const query = makeQuery(mongoJSON);

                    return query
                        .select()
                        .then((result) => {
                            result.should.be.an.Array().with.lengthOf(3);
                            result.should.matchIds([1, 2, 5]);
                        });
                });
            });
        });

        describe('IN $in', function () {
            it('basic case', function () {
                const mongoJSON = {
                    'posts_meta.like_count': {
                        $in: [42]
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(2);
                        result.should.matchIds([4, 5]);
                    });
            });

            it('multipe parameters', function () {
                const mongoJSON = {
                    'posts_meta.like_count': {
                        $in: [42, 11]
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(2);
                        result.should.matchIds([4, 5]);
                    });
            });

            it('combination with other fields', function () {
                const mongoJSON = {
                    $and: [
                        {
                            'posts_meta.like_count': {
                                $in: [10]
                            }
                        },
                        {
                            title: 'A Whole New World'
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(1);
                        result.should.matchIds([1]);
                    });
            });
        });

        describe('NOT IN $nin', function () {
            it('basic case', function () {
                const mongoJSON = {
                    'posts_meta.like_count': {
                        $nin: [42]
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(6);
                        result.should.matchIds([1, 2, 3, 6, 7, 8]);
                    });
            });

            it('multiple values', function () {
                const mongoJSON = {
                    'posts_meta.like_count': {
                        $nin: [42, 10]
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(5);
                        result.should.matchIds([2, 3, 6, 7, 8]);
                    });
            });

            it('multiple values with filter on parent table', function () {
                const mongoJSON = {
                    $and: [
                        {
                            'posts_meta.like_count': {
                                $nin: [42]
                            }
                        },
                        {
                            featured: false
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(2);
                        result.should.matchIds([1, 2]);
                    });
            });
        });
    });

    // A negated group matches exactly the posts its conditions don't match. These rely on
    // the base and many-to-many fixtures: every post's image is NULL except post 2's, and
    // post 2's published_at is NULL. Each group tests one of those columns, where a
    // comparison is unknown for a NULL and so is its plain SQL NOT. Every test fails if the
    // group is dropped, if it isn't negated, or if it is negated with a plain NOT.
    describe('Negated group $nor', function () {
        const matchIds = (mongoJSON, ids) => makeQuery(mongoJSON)
            .select()
            .then(result => result.should.matchIds(ids));

        it('keeps the posts with NULL in the column the group tests', function () {
            return matchIds({$nor: [{image: 'myimage.jpg'}]}, [1, 3, 4, 5, 6, 7, 8]);
        });

        it('negates a group that ORs a many-to-many relation with a column', function () {
            return matchIds({$nor: [{$or: [{image: 'myimage.jpg'}, {'tags.slug': 'cgi'}]}]}, [1, 4, 5, 6, 7, 8]);
        });

        it('negates a group that ANDs a many-to-many relation with a column', function () {
            // Post 2 has the animal tag and no published_at, so the group is unknown for it
            return matchIds({$nor: [{$and: [{'tags.slug': 'animal'}, {published_at: {$lt: '2015-06-02'}}]}]}, [1, 2, 3, 5, 6, 7, 8]);
        });

        it('negates a condition on the join table together with its relation, as an expansion writes it', function () {
            // Posts 4 and 6 have the animal tag second, posts 7 and 8 were published after 2015-06-03
            return matchIds({$nor: [{$or: [
                {$and: [{'tags.slug': 'animal'}, {'posts_tags.sort_order': 1}]},
                {published_at: {$gt: '2015-06-03'}}
            ]}]}, [1, 2, 3, 5]);
        });

        it('negates a many-to-many relation with an aliased table', function () {
            return matchIds({$nor: [{$or: [{'authors.slug': 'sam'}, {image: 'myimage.jpg'}]}]}, [1, 3, 5, 6, 7]);
        });

        it('negates a one-to-one relation, keeping the posts with no related row', function () {
            return matchIds({$nor: [{$or: [{'posts_meta.like_count': 42}, {image: 'myimage.jpg'}]}]}, [1, 3, 6, 7, 8]);
        });

        it('negates an $elemMatch on a one-to-one relation', function () {
            return matchIds({$nor: [{$or: [
                {posts_meta: {$elemMatch: {like_count: 42, meta_description: null}}},
                {image: 'myimage.jpg'}
            ]}]}, [1, 3, 4, 6, 7, 8]);
        });

        it('negates an aggregate relation', function () {
            return matchIds({$nor: [{$or: [{tag_count: 0}, {image: 'myimage.jpg'}]}]}, [1, 3, 4, 5, 6, 8]);
        });

        it('negates a group that ANDs an aggregate relation with a column', function () {
            // Post 2 has one tag and no published_at, so the group is unknown for it
            return matchIds({$nor: [{$and: [{tag_count: 1}, {published_at: {$lt: '2015-06-02'}}]}]}, [2, 4, 5, 6, 7, 8]);
        });

        it('ANDs the keys of one condition and ORs the conditions', function () {
            return Promise.all([
                matchIds({$nor: [{'tags.slug': 'animal', published_at: {$lt: '2015-06-02'}}]}, [1, 2, 3, 5, 6, 7, 8]),
                matchIds({$nor: [{image: 'myimage.jpg'}, {'tags.slug': 'cgi'}]}, [1, 4, 5, 6, 7, 8])
            ]);
        });

        it('applies next to an ordinary condition', function () {
            return matchIds({$and: [{featured: false}, {$nor: [{published_at: {$lt: '2015-06-02'}}]}]}, [2]);
        });

        it('applies inside an $or', function () {
            return matchIds({$or: [{'tags.slug': 'cgi'}, {$nor: [{published_at: {$lt: '2015-06-02'}}]}]}, [2, 3, 5, 6, 7, 8]);
        });

        it('negates a group that holds a negated group', function () {
            // The inner group is the posts without the classic tag: 2, 3, 7 and 8
            return matchIds({$nor: [{$or: [{image: 'myimage.jpg'}, {$nor: [{'tags.slug': 'classic'}]}]}]}, [1, 4, 5, 6]);
        });

        it('filters an UPDATE of the same table', function () {
            const rollback = new Error('rollback');

            // Rolled back, so the fixtures stay as they are for the tests after this one
            return knex.transaction(async (trx) => {
                await makeQuery({$nor: [{$or: [{image: 'myimage.jpg'}, {'tags.slug': 'cgi'}]}]})
                    .clearOrder()
                    .transacting(trx)
                    .update({title: 'Left out'});

                const ids = await trx('posts').where('title', 'Left out').orderBy('id').pluck('id');
                ids.should.eql([1, 4, 5, 6, 7, 8]);

                throw rollback;
            }).catch((err) => {
                if (err !== rollback) {
                    throw err;
                }
            });
        });

        describe('with a join row that has a NULL post_id', function () {
            // The relation's subquery then returns a NULL, so `posts.id IN (…)` is unknown
            // rather than false for every post it doesn't return
            before(function () {
                return knex('posts_tags').insert({post_id: null, tag_id: 3});
            });

            after(function () {
                return knex('posts_tags').whereNull('post_id').del();
            });

            it('keeps the posts the relation is unknown for', function () {
                return matchIds({$nor: [{'tags.slug': 'cgi'}]}, [1, 2, 4, 5, 6, 7, 8]);
            });
        });
    });

    // A condition on a joining table's column restricts the subquery of a condition beside it
    // on a relation that reads that table. With no such condition beside it, it is a condition
    // on its own relation, the first in the config whose joining table it is.
    // Tags by position: 1, 3 and 5 have one tag first (classic, cgi, classic), 2 has animal
    // first, 4 and 6 have classic first and animal (id 2) second, 7 has no tags, and 8 has
    // #internal (id 4) second and no tag first. Authors: 4 has sam first and pat second, 8 has
    // sam first and leslie second, every other post has one author. Comments: 1 has external_1
    // and 2 has external_2.
    describe('A condition on a joining table\'s column', function () {
        const matchIds = (mongoJSON, ids) => makeQuery(mongoJSON)
            .select()
            .then(result => result.should.matchIds(ids));

        describe('on its own', function () {
            it('matches the posts with such a join row', function () {
                return matchIds({'posts_tags.sort_order': 1}, [4, 6, 8]);
            });

            it('beside a column', function () {
                return matchIds({$and: [{featured: true}, {'posts_tags.sort_order': 1}]}, [4, 6, 8]);
            });

            it('negated, matches the posts with no such join row, as a negated condition on a relation does', function () {
                return matchIds({$and: [{featured: true}, {'posts_tags.sort_order': {$ne: 0}}]}, [7, 8]);
            });

            it('with $in', function () {
                return matchIds({'posts_tags.sort_order': {$in: [1]}}, [4, 6, 8]);
            });

            it('with $nin, matches the posts with no such join row', function () {
                return matchIds({'posts_tags.sort_order': {$nin: [0]}}, [7, 8]);
            });

            it('not null, matches the posts with no join row that has a value, as a relation\'s column does', function () {
                return matchIds({'posts_tags.sort_order': {$ne: null}}, [7]);
            });

            it('binds a string value, rather than reading it as a column', function () {
                return Promise.all([
                    matchIds({'posts_comments.comment_id': 'comment_id'}, []),
                    matchIds({'posts_comments.comment_id': 'external_2'}, [2])
                ]);
            });

            it('with a regex', function () {
                return matchIds({'posts_comments.comment_id': {$regex: /_2$/}}, [2]);
            });

            it('beside another condition on the same joining table, both hold on the same join row', function () {
                // Posts 4 and 6 have a tag first and animal second
                return matchIds({$and: [{'posts_tags.sort_order': 0}, {'posts_tags.tag_id': 2}]}, [2]);
            });

            it('negated, beside a positive condition on the same joining table, is a subquery of its own', function () {
                // Posts 4 and 6 have animal at a position other than first, but they have a tag first
                return matchIds({$and: [{'posts_tags.sort_order': {$ne: 0}}, {'posts_tags.tag_id': {$in: [2, 4]}}]}, [8]);
            });
        });

        describe('beside a condition on a relation', function () {
            it('that is in a group, is a condition of its own', function () {
                return matchIds({$and: [{$and: [{'tags.slug': 'classic'}, {featured: true}]}, {'posts_tags.sort_order': 1}]}, [4, 6]);
            });

            it('on a many-to-many relation with another joining table, is a condition of its own', function () {
                return matchIds({$and: [{'authors.slug': 'sam'}, {'posts_tags.sort_order': 1}]}, [4, 8]);
            });

            it('on a one-to-one relation, is a condition of its own', function () {
                return matchIds({$and: [{'posts_meta.like_count': 42}, {'posts_tags.sort_order': 1}]}, [4]);
            });

            it('on an aggregate of another table, is a condition of its own', function () {
                return matchIds({$and: [{author_count: {$gt: 0}}, {'posts_tags.sort_order': 1}]}, [4, 6, 8]);
            });

            it('on an aggregate that names its table by an alias, is a condition of its own', function () {
                // The aggregate's subquery reads posts_tags as pt, so it has no posts_tags to restrict
                return matchIds({$and: [{aliased_public_tag_count: {$gt: 0}}, {'posts_tags.sort_order': 1}]}, [4, 6]);
            });

            describe('on an aggregate that joins the joining table', function () {
                // Each counts a post's authors over the post's tags
                const relations = {
                    tags: {
                        tableName: 'tags',
                        type: 'manyToMany',
                        joinTable: 'posts_tags',
                        joinFrom: 'post_id',
                        joinTo: 'tag_id'
                    },
                    tagged_author_count: {
                        type: 'aggregate',
                        aggregate: {fn: 'countDistinct', column: 'posts_authors.author_id'},
                        tableName: 'posts_authors',
                        joinFrom: 'post_id',
                        joins: [{tableName: 'posts_tags', from: 'post_id', to: 'post_id'}]
                    },
                    aliased_tagged_author_count: {
                        type: 'aggregate',
                        aggregate: {fn: 'countDistinct', column: 'pa.author_id'},
                        tableName: 'posts_authors',
                        tableNameAs: 'pa',
                        joinFrom: 'post_id',
                        joins: [{tableName: 'posts_tags', tableNameAs: 'pt', from: 'post_id', to: 'post_id'}]
                    }
                };

                const matchAggregateIds = (mongoJSON, ids) => convertor(knex('posts'), mongoJSON, {relations})
                    .select()
                    .orderBy('id')
                    .then(result => result.should.matchIds(ids));

                it('restricts the rows it reads', function () {
                    // Posts 4, 6 and 8 have an author counted over a tag second, post 7 has no tag at all
                    return matchAggregateIds({$and: [{tagged_author_count: 0}, {'posts_tags.sort_order': 1}]}, [1, 2, 3, 5, 7]);
                });

                it('by an alias, is a condition of its own', function () {
                    return matchAggregateIds({$and: [{aliased_tagged_author_count: {$gt: 0}}, {'posts_tags.sort_order': 1}]}, [4, 6, 8]);
                });
            });

            it('on another relation through the same joining table, restricts its join rows', function () {
                // Posts 4 and 6 have animal second and another tag first
                return matchIds({$and: [{'topics.slug': 'animal'}, {'posts_tags.sort_order': 0}]}, [2]);
            });

            it('on its relation, when another relation has its own joining table condition', function () {
                // pat is the second author of post 4 only
                return matchIds({$and: [
                    {'authors.slug': 'pat'},
                    {'posts_authors.sort_order': 1},
                    {'tags.slug': 'animal'},
                    {'posts_tags.sort_order': 1}
                ]}, [4]);
            });
        });

        describe('in a group', function () {
            it('of only joining table conditions inside an $or', function () {
                // Posts 4 and 8 have a tag second and an author second, post 2 is a draft
                return matchIds({$or: [
                    {$and: [{'posts_tags.sort_order': 1}, {'posts_authors.sort_order': 1}]},
                    {status: 'draft'}
                ]}, [2, 4, 8]);
            });

            it('negated, matches the posts with no such join row', function () {
                // What nql parses -(posts_tags.sort_order:0) to
                return matchIds({$nor: [{'posts_tags.sort_order': 0}]}, [7, 8]);
            });

            it('negated, beside a column', function () {
                // What nql parses -(posts_tags.sort_order:0+featured:true) to. Posts 3 to 6 are
                // featured and have a tag first
                return matchIds({$nor: [{$and: [{'posts_tags.sort_order': 0}, {featured: true}]}]}, [1, 2, 7, 8]);
            });

            it('negated, beside a relation with another joining table', function () {
                // Posts 4 and 8 are by sam and have a tag second
                return matchIds({$nor: [{$and: [{'authors.slug': 'sam'}, {'posts_tags.sort_order': 1}]}]}, [1, 2, 3, 5, 6, 7]);
            });
        });

        // Ghost's event models, such as MemberClickEvent, query a joining table with a relation
        // whose joining table is the table queried
        describe('on a query of the joining table itself', function () {
            const relations = {
                tag: {
                    tableName: 'tags',
                    tableNameAs: 'tag',
                    type: 'manyToMany',
                    joinTable: 'posts_tags',
                    joinFrom: 'id',
                    joinTo: 'tag_id'
                }
            };

            const matchJoinRows = (mongoJSON, rows) => convertor(knex('posts_tags'), mongoJSON, {relations})
                .select('post_id', 'tag_id')
                .orderBy('id')
                .then(result => result.map(row => [row.post_id, row.tag_id]).should.eql(rows));

            it('on its own', function () {
                return matchJoinRows({'posts_tags.sort_order': 1}, [[4, 2], [6, 2], [8, 4]]);
            });

            it('beside its relation', function () {
                return matchJoinRows({$and: [{'tag.slug': 'animal'}, {'posts_tags.sort_order': 1}]}, [[4, 2], [6, 2]]);
            });
        });

        // Ghost's MemberCreatedEvent left-joins its relation's table
        describe('of a relation that left-joins its related table', function () {
            const relations = {
                comments: {
                    tableName: 'comments',
                    type: 'manyToMany',
                    joinTable: 'posts_comments',
                    joinFrom: 'post_id',
                    joinTo: 'comment_id',
                    joinToForeign: 'comment_provider_id',
                    joinType: 'leftJoin'
                }
            };

            before(function () {
                return knex('posts_comments').insert({post_id: 3, comment_id: null});
            });

            after(function () {
                return knex('posts_comments').whereNull('comment_id').del();
            });

            it('on its own, keeps a join row with no related row', function () {
                // Built through the relation, as the inner-joined relation leaves post 3 out
                return Promise.all([
                    convertor(knex('posts'), {'posts_comments.post_id': {$in: [1, 3]}}, {relations})
                        .select()
                        .orderBy('id')
                        .then(result => result.should.matchIds([1, 3])),
                    matchIds({'posts_comments.post_id': {$in: [1, 3]}}, [1])
                ]);
            });
        });
    });

    describe('Aggregate', function () {
        // NOTE: these tests rely on the fixtures loaded by the Many-to-Many suite above.
        //       Tag counts per post: 1:1, 2:1, 3:1, 4:2, 5:1, 6:2, 7:0, 8:1
        //       Public tag counts per post (post 8's only tag is internal): 1:1, 2:1, 3:1, 4:2, 5:1, 6:2, 7:0, 8:0
        //       Author counts per post: 1:1, 2:1, 3:1, 4:2, 5:1, 6:1, 7:1, 8:2

        // CASE: an orphaned join table row (NULL post_id) must not poison the inverted
        //       NOT IN subqueries - without a NOT NULL guard a single NULL in the
        //       subquery result makes every zero-matching query return no rows
        before(function () {
            return knex('posts_tags').insert({post_id: null, tag_id: 3});
        });

        describe('EQUALS $eq', function () {
            it('tag_count equals 2', function () {
                const mongoJSON = {
                    tag_count: 2
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(2);
                        result.should.matchIds([4, 6]);
                    });
            });

            it('tag_count equals 1', function () {
                const mongoJSON = {
                    tag_count: 1
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(5);
                        result.should.matchIds([1, 2, 3, 5, 8]);
                    });
            });

            it('tag_count equals 0 includes posts with no tags', function () {
                const mongoJSON = {
                    tag_count: 0
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(1);
                        result.should.matchIds([7]);
                    });
            });
        });

        describe('NEGATION $ne', function () {
            it('tag_count is NOT 1 includes posts with no tags', function () {
                const mongoJSON = {
                    tag_count: {
                        $ne: 1
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(3);
                        result.should.matchIds([4, 6, 7]);
                    });
            });

            it('tag_count is NOT 0 excludes posts with no tags', function () {
                const mongoJSON = {
                    tag_count: {
                        $ne: 0
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(7);
                        result.should.matchIds([1, 2, 3, 4, 5, 6, 8]);
                    });
            });
        });

        describe('COMPARISONS $gt / $gte / $lt / $lte', function () {
            it('tag_count is > 1', function () {
                const mongoJSON = {
                    tag_count: {
                        $gt: 1
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(2);
                        result.should.matchIds([4, 6]);
                    });
            });

            it('tag_count is >= 1', function () {
                const mongoJSON = {
                    tag_count: {
                        $gte: 1
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(7);
                        result.should.matchIds([1, 2, 3, 4, 5, 6, 8]);
                    });
            });

            it('tag_count is >= 0 matches all posts', function () {
                const mongoJSON = {
                    tag_count: {
                        $gte: 0
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(8);
                        result.should.matchIds([1, 2, 3, 4, 5, 6, 7, 8]);
                    });
            });

            it('tag_count is < 2 includes posts with no tags', function () {
                const mongoJSON = {
                    tag_count: {
                        $lt: 2
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(6);
                        result.should.matchIds([1, 2, 3, 5, 7, 8]);
                    });
            });

            it('tag_count is < 1 only matches posts with no tags', function () {
                const mongoJSON = {
                    tag_count: {
                        $lt: 1
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(1);
                        result.should.matchIds([7]);
                    });
            });

            it('tag_count is <= 1 includes posts with no tags', function () {
                const mongoJSON = {
                    tag_count: {
                        $lte: 1
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(6);
                        result.should.matchIds([1, 2, 3, 5, 7, 8]);
                    });
            });
        });

        describe('IN $in', function () {
            it('tag_count is in [1, 2]', function () {
                const mongoJSON = {
                    tag_count: {
                        $in: [1, 2]
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(7);
                        result.should.matchIds([1, 2, 3, 4, 5, 6, 8]);
                    });
            });

            it('tag_count is in [0, 2] includes posts with no tags', function () {
                const mongoJSON = {
                    tag_count: {
                        $in: [0, 2]
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(3);
                        result.should.matchIds([4, 6, 7]);
                    });
            });
        });

        describe('NOT IN $nin', function () {
            it('tag_count is NOT in [1] includes posts with no tags', function () {
                const mongoJSON = {
                    tag_count: {
                        $nin: [1]
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(3);
                        result.should.matchIds([4, 6, 7]);
                    });
            });

            it('tag_count is NOT in [0, 1] excludes posts with no tags', function () {
                const mongoJSON = {
                    tag_count: {
                        $nin: [0, 1]
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(2);
                        result.should.matchIds([4, 6]);
                    });
            });
        });

        describe('numeric strings', function () {
            // CASE: numeric strings must match the same rows as their numeric value -
            //       bound as strings the comparison silently diverges from the JS-side
            //       inversion decision (SQLite never coerces: an integer aggregate
            //       always sorts below any string, so e.g. < '2' matched every post)
            it('tag_count is < "2" matches the same rows as the numeric value (inverted)', function () {
                const mongoJSON = {
                    tag_count: {
                        $lt: '2'
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(6);
                        result.should.matchIds([1, 2, 3, 5, 7, 8]);
                    });
            });

            it('tag_count is > "1" matches the same rows as the numeric value', function () {
                const mongoJSON = {
                    tag_count: {
                        $gt: '1'
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(2);
                        result.should.matchIds([4, 6]);
                    });
            });

            it('tag_count is in ["1", "2"] matches the same rows as the numeric values', function () {
                const mongoJSON = {
                    tag_count: {
                        $in: ['1', '2']
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(7);
                        result.should.matchIds([1, 2, 3, 4, 5, 6, 8]);
                    });
            });
        });

        describe('AND $and', function () {
            it('range conditions on the same aggregate combine in one subquery', function () {
                const mongoJSON = {
                    $and: [
                        {
                            tag_count: {
                                $gt: 0
                            }
                        },
                        {
                            tag_count: {
                                $lt: 2
                            }
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(5);
                        result.should.matchIds([1, 2, 3, 5, 8]);
                    });
            });

            it('negated and range conditions on the same aggregate combine in one subquery', function () {
                const mongoJSON = {
                    $and: [
                        {
                            tag_count: {
                                $ne: 1
                            }
                        },
                        {
                            tag_count: {
                                $lt: 5
                            }
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        // posts with 0 or 2 tags
                        result.should.be.an.Array().with.lengthOf(3);
                        result.should.matchIds([4, 6, 7]);
                    });
            });

            it('combined with a many-to-many relation', function () {
                const mongoJSON = {
                    $and: [
                        {
                            'tags.slug': 'animal'
                        },
                        {
                            tag_count: {
                                $gt: 1
                            }
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(2);
                        result.should.matchIds([4, 6]);
                    });
            });

            it('negated aggregate combined with a many-to-many relation', function () {
                const mongoJSON = {
                    $and: [
                        {
                            tag_count: {
                                $ne: 1
                            }
                        },
                        {
                            'tags.slug': 'animal'
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(2);
                        result.should.matchIds([4, 6]);
                    });
            });

            it('combined with a one-to-one relation', function () {
                const mongoJSON = {
                    $and: [
                        {
                            'posts_meta.like_count': 42
                        },
                        {
                            tag_count: {
                                $gt: 1
                            }
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(1);
                        result.should.matchIds([4]);
                    });
            });

            it('combined with a column on the parent table', function () {
                const mongoJSON = {
                    $and: [
                        {
                            featured: true
                        },
                        {
                            tag_count: 0
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(1);
                        result.should.matchIds([7]);
                    });
            });

            it('combined with another aggregate relation', function () {
                const mongoJSON = {
                    $and: [
                        {
                            tag_count: {
                                $gt: 1
                            }
                        },
                        {
                            author_count: {
                                $gt: 1
                            }
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(1);
                        result.should.matchIds([4]);
                    });
            });

            it('combined with a join table filter, restricting the aggregated rows', function () {
                const mongoJSON = {
                    $and: [
                        {
                            'posts_tags.sort_order': 1
                        },
                        {
                            tag_count: {
                                $gt: 0
                            }
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        // only posts 4, 6 and 8 have a tag attached with sort_order 1
                        result.should.be.an.Array().with.lengthOf(3);
                        result.should.matchIds([4, 6, 8]);
                    });
            });

            it('combined with a join table filter belonging to another relation', function () {
                // posts_authors is the authors relation's join table - it must restrict
                // the authors subquery only, the tag_count subquery never joins it
                const mongoJSON = {
                    $and: [
                        {
                            'authors.slug': 'pat'
                        },
                        {
                            'posts_authors.sort_order': 1
                        },
                        {
                            tag_count: {
                                $gt: 1
                            }
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        // pat is attached with sort_order 1 to post 4 only,
                        // posts 4 and 6 have more than one tag
                        result.should.be.an.Array().with.lengthOf(1);
                        result.should.matchIds([4]);
                    });
            });
        });

        describe('OR $or', function () {
            it('zero count or high count', function () {
                const mongoJSON = {
                    $or: [
                        {
                            tag_count: 0
                        },
                        {
                            tag_count: {
                                $gt: 1
                            }
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(3);
                        result.should.matchIds([4, 6, 7]);
                    });
            });

            it('range conditions on the same aggregate (inverted group)', function () {
                const mongoJSON = {
                    $or: [
                        {
                            tag_count: {
                                $lt: 1
                            }
                        },
                        {
                            tag_count: {
                                $gt: 1
                            }
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(3);
                        result.should.matchIds([4, 6, 7]);
                    });
            });

            it('combined with a column on the parent table', function () {
                const mongoJSON = {
                    $or: [
                        {
                            status: 'draft'
                        },
                        {
                            tag_count: {
                                $gt: 1
                            }
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(3);
                        result.should.matchIds([2, 4, 6]);
                    });
            });

            it('combined with a many-to-many relation', function () {
                const mongoJSON = {
                    $or: [
                        {
                            'tags.slug': 'cgi'
                        },
                        {
                            tag_count: {
                                $gt: 1
                            }
                        }
                    ]
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(3);
                        result.should.matchIds([3, 4, 6]);
                    });
            });
        });

        describe('config-driven joins and wheres', function () {
            it('public_tag_count is > 1 only counts qualifying rows', function () {
                const mongoJSON = {
                    public_tag_count: {
                        $gt: 1
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(2);
                        result.should.matchIds([4, 6]);
                    });
            });

            it('public_tag_count equals 1', function () {
                const mongoJSON = {
                    public_tag_count: 1
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(4);
                        result.should.matchIds([1, 2, 3, 5]);
                    });
            });

            it('public_tag_count equals 0 includes posts with only non-qualifying rows', function () {
                const mongoJSON = {
                    public_tag_count: 0
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(2);
                        result.should.matchIds([7, 8]);
                    });
            });

            it('aliased tables return the same results as unaliased', function () {
                const mongoJSON = {
                    aliased_public_tag_count: {
                        $gt: 1
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(2);
                        result.should.matchIds([4, 6]);
                    });
            });

            it('aliased tables return the same results as unaliased when inverted', function () {
                const mongoJSON = {
                    aliased_public_tag_count: 0
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(2);
                        result.should.matchIds([7, 8]);
                    });
            });
        });

        describe('SUM', function () {
            it('tag_sort_order_total is > 0', function () {
                const mongoJSON = {
                    tag_sort_order_total: {
                        $gt: 0
                    }
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(3);
                        result.should.matchIds([4, 6, 8]);
                    });
            });

            it('tag_sort_order_total equals 0 includes posts with no related rows and rows summing to zero', function () {
                const mongoJSON = {
                    tag_sort_order_total: 0
                };

                const query = makeQuery(mongoJSON);

                return query
                    .select()
                    .then((result) => {
                        result.should.be.an.Array().with.lengthOf(5);
                        result.should.matchIds([1, 2, 3, 5, 7]);
                    });
            });
        });
    });

    describe('[NOT IMPLEMENTED] One-to-Many', function () {});
});
