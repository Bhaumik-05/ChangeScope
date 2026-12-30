import { describe, expect, it } from 'vitest';
import { file, resolve } from './helpers.ts';

// F04 T3: JSX, hooks and `lazy` (AC8). Every expected link is worked out by hand from the samples.

const lines = (...text: string[]) => `${text.join('\n')}\n`;

const ui = file(
  'ui.tsx',
  lines(
    "import { create } from 'zustand';",
    'export function Button() { return <button />; }',
    'export function useTheme() { return 1; }',
    'export const useStore = create();',
    'export default function Page() { return <Button />; }',
  ),
);

describe('JSX and hooks (AC8)', () => {
  it('gives each use the type and rule of the table', async () => {
    const { links } = await resolve([
      ui,
      file(
        'app.tsx',
        lines(
          "import React, { Component, createElement, lazy } from 'react';",
          "import { Button, useStore, useTheme } from './ui';",
          "const Lazy = lazy(() => import('./ui'));",
          "const Other = React.lazy(() => import('./ui'));",
          'export function View() { useTheme(); useStore(); return <><Button /><Lazy /></>; }',
          'export function Made() { return createElement(Button); }',
          'export class Old extends Component { render() { return <Button />; } }',
          'export function useBoth() { useTheme(); }',
          'export function plain() { useTheme(); createElement(Button); }',
          'export const screens = [<Button />];',
          'mount(<Button />);',
        ),
      ),
    ]);

    const button = 'ui.tsx|component|Button';
    const theme = 'ui.tsx|hook|useTheme';
    expect(links).toEqual(
      [
        `RENDERS ui.tsx|component|Page -> ${button} jsx @ 5:<Button />`,
        "REFERENCES app.tsx|function|Lazy -> ui.tsx|component|Page lazy-import @ 3:lazy(() => import('./ui'))",
        "REFERENCES app.tsx|variable|Other -> ui.tsx|component|Page lazy-import @ 4:React.lazy(() => import('./ui'))",
        `USES_HOOK app.tsx|component|View -> ${theme} hook @ 5:useTheme()`,
        'USES_HOOK app.tsx|component|View -> ui.tsx|variable|useStore hook @ 5:useStore()',
        `RENDERS app.tsx|component|View -> ${button} jsx @ 5:<Button />`,
        'RENDERS app.tsx|component|View -> app.tsx|function|Lazy jsx @ 5:<Lazy />',
        `RENDERS app.tsx|component|Made -> ${button} jsx @ 6:Button`,
        `RENDERS app.tsx|method|Old.render -> ${button} jsx @ 7:<Button />`,
        'REFERENCES app.tsx|component|Old -> app.tsx|method|Old.render member @ 7:render() { return <Button />; }',
        `CALLS app.tsx|hook|useBoth -> ${theme} call @ 8:useTheme()`,
        `CALLS app.tsx|function|plain -> ${theme} call @ 9:useTheme()`,
        `REFERENCES app.tsx|function|plain -> ${button} reference @ 9:Button`,
        `REFERENCES app.tsx|variable|screens -> ${button} jsx @ 10:<Button />`,
        `REFERENCES app.tsx|file|app.tsx -> ${button} jsx @ 11:<Button />`,
      ].sort(),
    );
  });

  it('takes a `lazy` of the project for a call, and nothing more', async () => {
    const { links } = await resolve([
      ui,
      file(
        'near.tsx',
        lines('function lazy(load: unknown) {}', "const X = lazy(() => import('./ui'));"),
      ),
    ]);

    expect(links.filter((link) => link.includes(' near.tsx|'))).toEqual([
      "CALLS near.tsx|function|X -> near.tsx|function|lazy call @ 2:lazy(() => import('./ui'))",
    ]);
  });
});
