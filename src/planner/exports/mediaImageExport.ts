import type {
    MediaSharePresentationGroup,
    MediaShareTemplate,
} from '../progress/mediaSchooling';

import type { PreparedPng } from './pngExport';

export type PreparedMediaPng = PreparedPng;

export type { ShareResult } from './pngExport';

export {
    currentPng as currentMediaPng,
    preparePngData as prepareMediaPngData,
    sharePngFile as shareMediaPng,
    shareResultMessage,
} from './pngExport';

export function mediaPngKey(
    presentation: MediaSharePresentationGroup[],
    comment: string,
    date: string,
    template: MediaShareTemplate
): string {
    return JSON.stringify([
        presentation,
        comment,
        date,
        template,
    ]);
}
export function createMediaPngDownload(file: File) {
    const url = URL.createObjectURL(file);
    let tapped = false;
    let disposed = false;

    return {
        url,
        markDownload() { tapped = true; },
        dispose() {
            if (disposed) return;
            disposed = true;
            // A browser may still be consuming the URL after the link click.
            if (tapped) setTimeout(() => URL.revokeObjectURL(url), 30_000);
            else URL.revokeObjectURL(url);
        },
    };
}
