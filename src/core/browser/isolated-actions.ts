import {advancedDom} from './advanced-page.ts';
import {prepareForm, commitForm} from './form-page.ts';
import {locateText, clickLocated} from './text-page.ts';

type LocateArgs = Parameters<typeof locateText>[0];

// Installed in the website's isolated world. References stay local to the document.
export const isolatedActions = Object.freeze({
  advancedDom,
  fillRandomInput(args: Parameters<typeof advancedDom>[0]) {
    const prepared = advancedDom({...args, op: 'prepare-input'});
    if (!prepared.found) return prepared;
    advancedDom({...args, op: 'commit-input'});
    return {found: true, writtenAt: performance.timeOrigin + performance.now()};
  },
  click(args: LocateArgs) {
    const result = locateText(args);
    return {matches: result.matches, clicked: result.found && clickLocated(args)};
  },
  fill(args: LocateArgs) {
    if (!locateText(args).found || !prepareForm(args)) return null;
    return performance.timeOrigin + performance.now();
  },
  commitForm,
});
export type IsolatedAction = keyof typeof isolatedActions;
