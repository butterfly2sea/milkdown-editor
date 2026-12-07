import type { MilkdownPlugin } from '@milkdown/kit/ctx';
import { emphasisSchema, emphasisUnderscoreInputRule } from '@milkdown/kit/preset/commonmark';
import { strikethroughInputRule, strikethroughSchema } from '@milkdown/kit/preset/gfm';
import { $inputRule } from '@milkdown/kit/utils';
import {
  anchoredMarkRule,
  STRIKETHROUGH_RULE,
  UNDERSCORE_EMPHASIS_RULE,
} from '../anchored-mark-rule';

/** Milkdown's own rules for these two marks lack the trailing `$`; see
 *  {@link anchoredMarkRule} for what that does to the document. */
export const unanchoredUpstreamRules: MilkdownPlugin[] = [
  emphasisUnderscoreInputRule,
  strikethroughInputRule,
];

const underscoreEmphasisInputRule = $inputRule((ctx) =>
  anchoredMarkRule(UNDERSCORE_EMPHASIS_RULE, emphasisSchema.type(ctx), { marker: '_' }),
);

const strikethroughAnchoredInputRule = $inputRule((ctx) =>
  anchoredMarkRule(STRIKETHROUGH_RULE, strikethroughSchema.type(ctx)),
);

export const anchoredInputRules: MilkdownPlugin[] = [
  underscoreEmphasisInputRule,
  strikethroughAnchoredInputRule,
];
