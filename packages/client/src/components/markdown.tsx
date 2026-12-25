import { memo, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

// Rendered Markdown is pure: the same text never needs to be parsed twice.
// This matters because the study pane can hold nearly a megabyte of commentary.
const REMARK_PLUGINS = [remarkGfm];

export const Markdown = memo(function Markdown({ children }: { readonly children: string }): ReactNode {
  return <ReactMarkdown remarkPlugins={REMARK_PLUGINS}>{children}</ReactMarkdown>;
});
