import _ from 'lodash';
import type Hexo from 'hexo';

import { DEFAULT_OPTIONS, type GivenOptions, type PublistOptions } from './consts.js';
import { register as registerBibRenderer } from './bib-renderer.js';
import { PublistWidget } from './publist-widget.js';
import { PublistTag } from './publist-tag.js';
import { SSRFilter } from './filter.js';

/**
 * The site's options under `publist:`, completed from the defaults and
 * written back to the site's config. The deprecated `new_month` stands in
 * for `new_months` when only it is given, and logs a warning either way.
 */
export function processOptions(hexo: Hexo): PublistOptions {
    const { new_month, ...given } = (hexo.config['publist'] ?? {}) as GivenOptions;
    if (new_month != null) {
        hexo.log.warn("publist: the option 'new_month' is deprecated, name it 'new_months'");
    }
    const alias: Partial<PublistOptions> = new_month == null ? {} : { new_months: new_month };
    const opts: PublistOptions = _.defaults({}, given, alias, DEFAULT_OPTIONS);

    if (!opts.assets_prefix.endsWith('/')) {
        opts.assets_prefix = opts.assets_prefix + '/';
    }

    hexo.config['publist'] = opts;

    return opts;
}

export default function register(hexo: Hexo): void {
    const opts = processOptions(hexo);

    // register renderer bib in _data, which is inside the source box
    registerBibRenderer(hexo, opts);

    // a widget box containing js/css files for publist
    new PublistWidget(hexo, opts).register();

    // the actual tag
    new PublistTag(hexo, opts).register();

    // after generate filter to optionally do server-side rendering
    new SSRFilter(hexo, opts).register();
}
