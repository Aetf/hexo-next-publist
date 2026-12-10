import test from 'ava';

import { getHexo } from './helpers/index.js';
import { PublistWidget } from '../dist/publist-widget.js';

test.beforeEach('Init hexo', async t => {
    t.context.hexo = await getHexo();
    t.context.opts = {
        strict: true,
        assets_prefix: 'test',
    };
});

test('Routes are added to hexo', async t => {
    const { hexo, opts } = t.context;
    const publistWidget = new PublistWidget(hexo, opts);
    publistWidget.register();

    // load
    await hexo.load();

    const routes = hexo.route.list().sort();

    // main.css.map: the test runs in debug (development) mode, where webpack
    // >= 5.109 emits a source map for the extracted css
    t.deepEqual(routes, ['test/main.css', 'test/main.css.map', 'test/main.js']);

    // webpack works
    await t.notThrowsAsync(async () => {
        await hexo.route.get('test/main.css');
    });
    await t.notThrowsAsync(async () => {
        await hexo.route.get('test/main.js');
    });
});

function streamToString(stream) {
    const chunks = [];
    return new Promise((resolve, reject) => {
        stream.on('data', chunk => chunks.push(Buffer.from(chunk)));
        stream.on('error', reject);
        stream.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
}

/**
 * The names of the outermost `var()`s in `css` that resolve to nothing:
 * the property is declared nowhere in `css`, and the `var()` has no
 * fallback, or its fallback is a `var()` that resolves to nothing in turn.
 */
function unresolvedVars(css) {
    const declared = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map(m => m[1]));
    // the var() at `start`: its name, its fallback's text, and the index past its ')'
    const parse = start => {
        const name = /^var\(\s*(--[\w-]+)\s*/.exec(css.slice(start));
        const after = start + name[0].length;
        let close = after;
        for (let depth = 1; ; close++) {
            if (css[close] === '(') depth++;
            if (css[close] === ')' && --depth === 0) break;
        }
        const fallback = css[after] === ',' ? css.slice(after + 1, close).trim() : null;
        return { name: name[1], fallback, end: close + 1 };
    };
    const resolves = (ref) => {
        if (declared.has(ref.name)) return true;
        if (ref.fallback == null) return false;
        if (!ref.fallback.startsWith('var(')) return true;
        return resolves(parse(css.lastIndexOf(ref.fallback, ref.end)));
    };
    const unresolved = [];
    for (let at = css.indexOf('var('); at >= 0; ) {
        const ref = parse(at);
        if (!resolves(ref)) unresolved.push(ref.name);
        at = css.indexOf('var(', ref.end);
    }
    return unresolved;
}

test('Every custom property the stylesheet reads resolves', async t => {
    const { hexo, opts } = t.context;
    new PublistWidget(hexo, opts).register();
    await hexo.load();

    const css = await streamToString(hexo.route.get('test/main.css'));
    t.true(css.includes('var('));
    t.deepEqual([...new Set(unresolvedVars(css))].sort(), []);
});
