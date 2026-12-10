import test from 'ava';

import { getHexo } from './helpers/index.js';

import { PublistTag, buildDateMs } from '../dist/publist-tag.js';

// 2024-01-15T00:00:00Z
const EPOCH = '1705276800';

const instOpts = `
version: 2
venues:
  Abc:
    category: Conferences
    occurrences:
    - key: abc'1
      name: The First ABC
      date: 2023-12-14
    - key: abc'2
      name: The Second ABC
      date: 2024-03-01
`;

const entry = (confkey, title) => ({
    confkey, title, links: [], badges: [], coauthors: [], meta: {}, bib: { fields: {} },
});

/** The tag's output, rendered with SOURCE_DATE_EPOCH set and the clock reading `clockMs`. */
function renderAt(hexo, clockMs) {
    const now = Date.now;
    const epoch = process.env.SOURCE_DATE_EPOCH;
    Date.now = () => clockMs;
    process.env.SOURCE_DATE_EPOCH = EPOCH;
    try {
        return new PublistTag(hexo, { strict: true, new_months: 3 }, 'test-id')
            ._tag(['test'], instOpts, { source: 'test.md' });
    } finally {
        Date.now = now;
        if (epoch == null) {
            delete process.env.SOURCE_DATE_EPOCH;
        } else {
            process.env.SOURCE_DATE_EPOCH = epoch;
        }
    }
}

test('Renders alike at any clock, given one SOURCE_DATE_EPOCH', async t => {
    const hexo = await getHexo();
    hexo.locals.set('data', { test: { items: [entry("abc'1", 'Recent'), entry("abc'2", 'Later')] } });

    const dayAfter = renderAt(hexo, Number(EPOCH) * 1000 + 24 * 3600 * 1000);
    const yearsAfter = renderAt(hexo, Date.UTC(2034, 0, 15));

    t.is(yearsAfter, dayAfter);
    // as of the epoch, the first entry is within 3 months and the second is unpublished
    t.regex(dayAfter, /Label--info">New</);
    t.notRegex(dayAfter, /Later/);
});

test('A SOURCE_DATE_EPOCH that is not whole seconds is an error', async t => {
    const hexo = await getHexo();
    t.throws(() => buildDateMs(hexo, { SOURCE_DATE_EPOCH: '2024-01-15' }), { message: /not a whole number of seconds/ });
});
