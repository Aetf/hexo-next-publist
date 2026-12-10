import pathFn from 'node:path';
import crypto from 'node:crypto';

import chalk from 'chalk';
import type Hexo from 'hexo';

import { process_tag } from '../bib-wasm/pkg/publist_bib_wasm.js';

import { TEMPLATE_DIR, PublistStrictAbort, type PublistOptions } from './consts.js';
import type { BibItem } from './bib-renderer.js';

/** The rendering context hexo passes to a tag: where the tag appears. */
export interface TagContext {
    source: string;
}

/**
 * The ids issued so far in each render of a page. A tag is called with the
 * render's context object, which nunjucks copies afresh for every render
 * (`Context.init`), so the object stands for one render of one page and
 * every instance on that page shares it.
 */
const issuedIds = new WeakMap<TagContext, Set<string>>();

/**
 * An instance's id: a digest of its content (the bib data it names and the
 * text between its tags) and of its place on the page, the least number
 * whose digest no instance above it on the same page holds, which counts
 * the equal instances above it. Equal instances on one page take distinct
 * ids, and a page rendered again gives every instance the id it had before.
 */
export function instanceId(dataName: string, content: string, context: TagContext): string {
    let issued = issuedIds.get(context);
    if (issued == null) {
        issued = new Set();
        issuedIds.set(context, issued);
    }
    for (let place = 0; ; place++) {
        const digest = crypto.createHash('sha256')
            .update(JSON.stringify([dataName, content, place]))
            .digest('hex');
        const id = `publist-${digest.slice(0, 8)}`;
        if (!issued.has(id)) {
            issued.add(id);
            return id;
        }
    }
}

function formatLocation(context: TagContext): string {
    return `${chalk.magenta(context.source)}: publist`;
}

// Necessary for this error to survive from NunJucks error prettify
function tagErrorSafe(err: Error): void {
    Object.assign(err, { lineno: 1, Update: () => err });
}

export class PublistTagError extends Error {
    /**
     * The message should NOT match /Line (\d+), Column \d+/ to survive from hexo's formatNunJucksError
     */
    constructor(message: string, context: TagContext, caller?: (...args: never[]) => unknown) {
        super(`${formatLocation(context)}: ${message}`);
        this.name = 'PublistTagError';
        Error.captureStackTrace(this, caller ?? PublistTagError);
        tagErrorSafe(this);
    }
}

interface WasmDiag {
    level: 'warn' | 'info';
    message: string;
}

interface WasmFatal {
    kind: 'tag' | 'strict';
    message: string;
}

/** A publication entry as handed to the template, JSON all the way down. */
export interface ResolvedPub extends BibItem {
    conf: Record<string, unknown> | null;
    date: string;
    year: string;
    is_new: boolean;
    extra: Record<string, unknown[]>;
    extra_json_escaped: string;
}

export interface TagResult {
    instOpts: Record<string, unknown>;
    pubs: ResolvedPub[];
    fspecs: unknown[];
    logs: WasmDiag[];
    fatal: WasmFatal | null;
}

/** Whether this process has logged that the clock stands in for SOURCE_DATE_EPOCH. */
let clockLogged = false;

/**
 * The date a build is measured from, in milliseconds since the epoch: which
 * entries are new, and which are unpublished because they are dated after
 * it. It is SOURCE_DATE_EPOCH, whole seconds since the epoch, when the
 * environment sets it (the reproducible-builds convention), so builds given
 * one value render alike whenever they run; a value that is not whole
 * seconds is an error. Unset, it is the clock, and the first such read in a
 * process logs that.
 */
export function buildDateMs(hexo: Hexo, env: NodeJS.ProcessEnv = process.env): number {
    const epoch = env['SOURCE_DATE_EPOCH'];
    if (epoch == null) {
        if (!clockLogged) {
            clockLogged = true;
            hexo.log.info('publist: SOURCE_DATE_EPOCH is unset, so new and unpublished entries follow the clock');
        }
        return Date.now();
    }
    if (!/^\d+$/.test(epoch)) {
        throw new Error(`publist: SOURCE_DATE_EPOCH is not a whole number of seconds: '${epoch}'`);
    }
    return Number(epoch) * 1000;
}

/**
 * Run the whole tag data pipeline (yaml parsing/validation, conf matching,
 * date resolution, sorting, filter specs) in the wasm module, then surface
 * its diagnostics through hexo's log and error conventions.
 */
export function resolvePublist(
    hexo: Hexo,
    opts: Partial<PublistOptions>,
    instOptsYaml: string | Buffer,
    items: BibItem[],
    context: TagContext,
): TagResult {
    const input = {
        yaml: String(instOptsYaml),
        items,
        strict: opts.strict ?? false,
        newMonth: opts.new_months ?? null,
        nowMs: buildDateMs(hexo),
    };
    const result = JSON.parse(process_tag(JSON.stringify(input))) as TagResult;

    for (const log of result.logs) {
        hexo.log[log.level](`${formatLocation(context)}: ${log.message}`);
    }
    if (result.fatal != null) {
        if (result.fatal.kind === 'tag') {
            throw new PublistTagError(result.fatal.message, context);
        }
        throw new PublistStrictAbort(
            context.source,
            new Error(`${formatLocation(context)}: ${result.fatal.message}`),
        );
    }
    return result;
}

export class PublistTag {
    constructor(
        private readonly hexo: Hexo,
        private readonly opts: Partial<PublistOptions>,
        private readonly test_id?: string,
    ) {}

    /**
     * @param args Arguments to the tag, whitespace split
     * @param content The content between the opening and ending tag
     * @param context The calling context, contains info about the rendering source
     */
    _tag = ([dataName]: string[], content: string, context: TagContext): string => {
        const { hexo, opts, test_id } = this;

        const hexoData = hexo.locals.get('data') as Record<string, { items: BibItem[] }>;
        const data = dataName == null ? undefined : hexoData[dataName];
        if (dataName == null || data == null) {
            throw new PublistTagError(`Could not find your bibtex file named ${dataName}.bib`, context);
        }
        const rawPubs = data.items;

        try {
            const { instOpts, pubs, fspecs } = resolvePublist(hexo, opts, content, rawPubs, context);

            const publist_id = test_id ?? instanceId(dataName, content, context);

            hexo.log.info(`${formatLocation(context)}: created with ${pubs.length} bib entries`);
            const locals = this._bindHelpers({
                // directly inject items into the template context
                pubs,
                fspecs,
                instOpts,
                opts,
                publist_id,
                // emulate hexo's own local environment in the rendering
                config: hexo.config,
                theme: Object.assign({}, hexo.config, hexo.theme.config, hexo.config.theme_config),
                layout: 'layout',
                cache: false,
                env: hexo.env,
                page: this,
                view_dir: TEMPLATE_DIR,
            });

            try {
                return hexo.render.renderSync({
                    path: pathFn.join(TEMPLATE_DIR, 'publist.njk'),
                }, locals);
            } catch (err) {
                // wrap our internal nunjucks render error, and do not have [Line xx, Column xx] in the message
                // so hexo don't confuse it with the context of outside document.
                const message = err instanceof Error ? err.message : String(err);
                const e = new PublistTagError(
                    `Publist internal error:\n` + message.replace(/\((.+)\) \[Line (\d+), Column (\d+)\]/, '$1:$2:$3'),
                    context,
                );
                e.cause = err;
                throw e;
            }
        } catch (err) {
            if (err instanceof Error && !(err instanceof PublistTagError)) {
                tagErrorSafe(err);
            }
            throw err;
        }
    };

    _bindHelpers = (locals: Record<string, unknown>): Record<string, unknown> => {
        const helpers = this.hexo.extend.helper.list();
        for (const key of Object.keys(helpers)) {
            locals[key] = helpers[key]!.bind(locals as never);
        }

        return locals;
    };

    register = (): void => {
        const { hexo, _tag } = this;
        hexo.extend.tag.register(
            'publist',
            function (this: TagContext, args: string[], body: string) {
                return _tag(args, body, this);
            },
            { ends: true, async: false },
        );
    };
}
