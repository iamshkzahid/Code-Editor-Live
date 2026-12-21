import type { DiagnosticRecord } from '../core/DiagnosticEngine';
import { IdentityVoice } from './IdentityVoice';
import { resolveNextAction, type NextAction } from './NextAction';

export type ExplanationConfidence = 'high' | 'medium' | 'low';

export interface ExplainedDiagnostic {
  headline: string;
  explanation: string;
  whyShowing: string;
  nextAction: NextAction;
  recoverySteps: string[];
  confidence: ExplanationConfidence;
  technicalMessage: string;
  code?: string;
  file?: string;
  line?: number;
  col?: number;
  stack?: string;
  source?: string;
}

interface PatternRule {
  test: (msg: string) => boolean;
  confidence: ExplanationConfidence;
  headline: (msg: string) => string;
  explanation: (msg: string) => string;
  recoverySteps: (msg: string) => string[];
}

const PATTERNS: PatternRule[] = [
  {
    test: (m) => /expected "\)"|expected '\)'|expected "\}"|expected '\}'/i.test(m),
    confidence: 'high',
    headline: (m) => {
      if (/[\)]/.test(m)) return "Looks like a closing ')' is missing.";
      if (/[\}]/.test(m)) return "Looks like a closing '}' is missing.";
      return 'Looks like a closing bracket is missing.';
    },
    explanation: () =>
      'The parser became confused later in the file. The missing bracket may be closer to the earlier opening expression.',
    recoverySteps: (m) => {
      const bracket = /[\}\)\]]/.test(m) ? m.match(/["']([\}\)\]])["']/)?.[1] : undefined;
      const expected = bracket ?? ')';
      return [
        `Press “Open” above to jump to the reported location.`,
        `Looking back from there, find the opening bracket that has no matching “${expected}” — start with the nearest unmatched opener above the error.`,
        `Add the missing “${expected}” at the end of that expression, then save to rebuild.`,
      ];
    },
  },
  {
    test: (m) => /unexpected token/i.test(m),
    confidence: 'medium',
    headline: () => 'The compiler found unexpected syntax here.',
    explanation: () =>
      'Based on available evidence, a symbol or punctuation may be missing or misplaced near this location.',
    recoverySteps: () => [
      'Press “Open” above to jump to the reported location.',
      'Look at the text immediately before the highlighted spot for a missing comma, closing bracket, or stray character.',
      'Fix the punctuation there, then save to rebuild.',
    ],
  },
  {
    test: (m) => /expected .+ but found/i.test(m) || /expected "\)"|expected '\)'/i.test(m),
    confidence: 'high',
    headline: (m) => {
      if (/[\)\]\}]/.test(m)) return "Looks like a closing bracket or parenthesis is missing.";
      return 'The parser expected different syntax here.';
    },
    explanation: () =>
      'Based on available evidence, an opening bracket or parenthesis may not have been closed before this point.',
    recoverySteps: (m) => {
      const expected = m.match(/expected\s+["']?([^\s"']+)["']?/i)?.[1];
      if (expected) {
        return [
          'Press “Open” above to jump to the reported location.',
          `The parser expected “${expected}” here — look back at the matching opening bracket above and check whether it was closed too early or never.`,
          `Add the missing “${expected}”, then save to rebuild.`,
        ];
      }
      return [
        'Press “Open” above to jump to the reported location.',
        'Look back at the nearest unmatched opening bracket above the error.',
        'Add the missing closing bracket, then save to rebuild.',
      ];
    },
  },
  {
    test: (m) => /unterminated|unclosed/i.test(m),
    confidence: 'medium',
    headline: () => 'This may be related to an unmatched bracket or quote.',
    explanation: () =>
      'The compiler reported an unterminated construct. The actual mismatch may be earlier in the file.',
    recoverySteps: () => [
      'Press “Open” above to jump to the reported location.',
      'Scan that line (and the one before it) for an opening quote or backtick with no closing partner on the same line.',
      'Add the missing closing quote, then save to rebuild.',
    ],
  },
  {
    test: (m) => /could not resolve|cannot find module|file not found/i.test(m),
    confidence: 'high',
    headline: (m) => {
      const mod = m.match(/['"]([^'"]+)['"]/);
      return mod
        ? `The module "${mod[1]}" could not be found.`
        : 'An import could not be resolved.';
    },
    explanation: () =>
      'Check that the import path is correct and the file exists in your project.',
    recoverySteps: (m) => {
      const mod = m.match(/["']([^"']+)["']/)?.[1];
      const target = mod ? `“${mod}”` : 'this import';
      return [
        'Press “Open” above to jump to the import statement.',
        `Check the spelling and path of ${target} against the Explorer — note the file extension must match what is actually on disk.`,
        'Correct the import path (or create the missing file), then save to rebuild.',
      ];
    },
  },
  {
    test: (m) => /has no exported|missing export|export named|no matching export/i.test(m),
    confidence: 'high',
    headline: (m) => {
      const ex =
        m.match(/for import\s+["']?(\w+)["']?/i) ??
        m.match(/export(?:ed)?\s+(?:member\s+)?['"]?(\w+)['"]?/i);
      return ex
        ? `The export "${ex[1]}" is missing from this module.`
        : 'A named export appears to be missing.';
    },
    explanation: () =>
      'The importing file expects a symbol that this module does not export.',
    recoverySteps: (m) => {
      const ex =
        m.match(/for import\s+["']?(\w+)["']?/i) ??
        m.match(/export(?:ed)?\s+(?:member\s+)?["']?(\w+)["']?/i);
      const symbol = ex?.[1];
      return [
        'Press “Open” above to jump to the import statement.',
        symbol
          ? `Open the module it imports from and confirm it actually exports “${symbol}” (watch for a renamed or mistyped export).`
          : 'Open the module it imports from and confirm the imported name is actually exported there.',
        'Fix the import name (or add the missing export), then save to rebuild.',
      ];
    },
  },
  {
    test: (m) =>
      /undefined is not an object|cannot read propert|cannot read properties of undefined|null is not an object/i.test(
        m
      ),
    confidence: 'medium',
    headline: () => 'Something may be undefined when this line runs.',
    explanation: () =>
      'Based on available evidence, a value was used before it was defined or returned from a function.',
    recoverySteps: () => [
      'Press “Open” above to jump to the line that failed.',
      'Trace the value backwards: check whether it can be undefined/null on this path (a fetch that has not resolved, a find() with no match, an optional prop).',
      'Guard the access (optional chaining or an explicit check) or fix where the value is produced, then save to rebuild.',
    ],
  },
  {
    test: (m) => /parse error|syntax error/i.test(m),
    confidence: 'medium',
    headline: () => 'The compiler reported a syntax error.',
    explanation: () =>
      'The exact cause may be nearby. Review the lines above this location for missing punctuation.',
    recoverySteps: () => [
      'Press “Open” above to jump to the reported location.',
      'Review the lines just above it — syntax errors are usually missing punctuation on a nearby line, not at the exact spot reported.',
      'Fix the punctuation, then save to rebuild.',
    ],
  },
];

function whyShowingFor(record: DiagnosticRecord): string {
  switch (record.source) {
    case 'runtime':
      return 'The preview reported this while running your application.';
    case 'build':
      return 'The compiler reported this during the latest build.';
    case 'esbuild':
    default:
      return 'The compiler reported this during the latest build.';
  }
}

function genericExplanation(record: DiagnosticRecord): Pick<ExplainedDiagnostic, 'headline' | 'explanation' | 'confidence' | 'recoverySteps'> {
  return {
    headline: IdentityVoice.explain({
      headline: 'Review this compiler message',
      technicalMessage: record.message,
      confidence: 'low',
    }),
    explanation:
      'Based on available evidence, this may need a closer look at the reported location and nearby code.',
    confidence: 'low',
    recoverySteps: [
      'Press “Open” above to jump to the reported location.',
      'Read the technical detail below for the exact compiler wording, then compare it with the surrounding code.',
      'Make the smallest likely correction, save, and check whether this problem clears.',
    ],
  };
}

export function explainDiagnostic(record: DiagnosticRecord): ExplainedDiagnostic {
  const msg = record.message;
  const whyShowing = whyShowingFor(record);
  const nextAction = resolveNextAction(record);

  for (const pattern of PATTERNS) {
    if (pattern.test(msg)) {
      const headline =
        pattern.confidence === 'high'
          ? pattern.headline(msg)
          : IdentityVoice.explain({
              headline: pattern.headline(msg),
              technicalMessage: record.message,
              confidence: pattern.confidence,
            });

      return {
        headline,
        explanation: pattern.explanation(msg),
        whyShowing,
        nextAction,
        recoverySteps: pattern.recoverySteps(msg),
        confidence: pattern.confidence,
        technicalMessage: record.technicalMessage,
        code: record.code,
        file: record.file,
        line: record.line,
        col: record.col,
        stack: record.stack,
        source: record.source,
      };
    }
  }

  const generic = genericExplanation(record);
  return {
    ...generic,
    whyShowing,
    nextAction,
    technicalMessage: record.technicalMessage,
    code: record.code,
    file: record.file,
    line: record.line,
    col: record.col,
    stack: record.stack,
    source: record.source,
  };
}

export function groupByFile(
  records: DiagnosticRecord[],
  activeFile?: string | null
): Map<string, DiagnosticRecord[]> {
  const ordered = orderDiagnostics(records, activeFile);
  const groups = new Map<string, DiagnosticRecord[]>();
  for (const record of ordered) {
    const key = record.file ?? '(no file)';
    const list = groups.get(key) ?? [];
    list.push(record);
    groups.set(key, list);
  }
  return groups;
}

const SEVERITY_RANK: Record<string, number> = { error: 0, warning: 1, info: 2 };

export function orderDiagnostics(
  records: DiagnosticRecord[],
  activeFile?: string | null
): DiagnosticRecord[] {
  return [...records].sort((a, b) => {
    const aActive = activeFile && a.file === activeFile ? 0 : 1;
    const bActive = activeFile && b.file === activeFile ? 0 : 1;
    if (aActive !== bActive) return aActive - bActive;

    const sev = (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9);
    if (sev !== 0) return sev;

    const lineA = a.line ?? Number.MAX_SAFE_INTEGER;
    const lineB = b.line ?? Number.MAX_SAFE_INTEGER;
    if (lineA !== lineB) return lineA - lineB;

    return b.updatedAt - a.updatedAt;
  });
}
