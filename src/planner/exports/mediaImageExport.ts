import type {
    MediaSharePresentationGroup,
    MediaShareTemplate,
} from '../progress/mediaSchooling';

export type { ShareResult } from './pngExport';

export {
    preparePngData as prepareMediaPngData,
    sharePngFile as shareMediaPng,
    shareResultMessage,
} from './pngExport';

export function mediaPngKey(
    presentation: MediaSharePresentationGroup[],
    comment: string,
    date: string,
    template: MediaShareTemplate,
): string {
    return JSON.stringify([
        presentation,
        comment,
        date,
        template,
    ]);
}