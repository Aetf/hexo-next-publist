import test from 'ava';

import { getHexo } from './helpers/index.js';

import { processOptions } from '../dist/index.js';

async function optionsFrom(given) {
    const hexo = await getHexo();
    const warnings = [];
    hexo.log.warn = message => warnings.push(message);
    hexo.config.publist = given;
    return { opts: processOptions(hexo), warnings };
}

test('Deprecated new_month stands in for new_months, with a warning', async t => {
    const { opts, warnings } = await optionsFrom({ new_month: 6 });
    t.is(opts.new_months, 6);
    t.is(opts.new_month, undefined);
    t.is(warnings.length, 1);
    t.regex(warnings[0], /'new_month' is deprecated/);
});

test('new_months wins over the deprecated new_month', async t => {
    const { opts } = await optionsFrom({ new_month: 6, new_months: 1 });
    t.is(opts.new_months, 1);
});
