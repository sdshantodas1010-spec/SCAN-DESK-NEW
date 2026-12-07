function buildNotebookSvgDataUrl(opts: {
  badge: string;
  courseCode: string;
  title: string;
  subtitle: string;
  lines: string[];
  accentColor: string;
}): string {
  const esc = (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const ruleLines = Array.from({ length: 18 }, (_, i) => {
    const y = 260 + i * 48;
    return `<line x1="72" y1="${y}" x2="828" y2="${y}" stroke="#cbd5e1" stroke-width="1" />`;
  }).join('');

  const textLines = opts.lines
    .slice(0, 14)
    .map((line, i) => {
      const y = 250 + i * 48;
      const isHeading = line.startsWith('•') || line.endsWith(':');
      return `<text x="122" y="${y}" font-family="system-ui, -apple-system, sans-serif" font-size="${
        isHeading ? '22' : '20'
      }" font-weight="${isHeading ? '700' : '500'}" fill="${
        isHeading ? '#0f172a' : '#334155'
      }">${esc(line)}</text>`;
    })
    .join('');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200" viewBox="0 0 900 1200">
    <rect width="900" height="1200" fill="#faf9f5" />
    <line x1="104" y1="0" x2="104" y2="1200" stroke="#fda4af" stroke-width="2" />
    ${ruleLines}
    <rect x="72" y="54" width="756" height="148" rx="14" fill="#ffffff" stroke="#e2e8f0" stroke-width="2" />
    <rect x="96" y="76" width="142" height="30" rx="6" fill="${opts.accentColor}" />
    <text x="167" y="96" text-anchor="middle" font-family="ui-monospace, monospace" font-size="14" font-weight="700" fill="#ffffff">${esc(
      opts.badge
    )}</text>
    <text x="256" y="97" font-family="ui-monospace, monospace" font-size="16" font-weight="700" fill="${
      opts.accentColor
    }">${esc(opts.courseCode)}</text>
    <text x="96" y="144" font-family="system-ui, -apple-system, sans-serif" font-size="30" font-weight="800" fill="#0f172a">${esc(
      opts.title
    )}</text>
    <text x="96" y="178" font-family="system-ui, -apple-system, sans-serif" font-size="17" font-weight="500" fill="#64748b">${esc(
      opts.subtitle
    )}</text>
    ${textLines}
    <text x="450" y="1148" text-anchor="middle" font-family="ui-monospace, monospace" font-size="14" fill="#94a3b8">Genesis22 ScanDesk · Student Notebook Sheet</text>
  </svg>`;

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export const SAMPLE_OOP_NOTE_URL = buildNotebookSvgDataUrl({
  badge: 'LECTURE NOTE',
  courseCode: 'CSE 1201 · 1st Year 2nd Sem',
  title: 'Object-Oriented Programming',
  subtitle: 'Polymorphism, Abstract Classes & Interfaces',
  accentColor: '#0d9488',
  lines: [
    '• Core OOP Pillars:',
    '1. Encapsulation: Binding data & methods with private fields.',
    '2. Inheritance: Reusing & extending parent class behavior.',
    '3. Polymorphism: Compile-time (Overloading) vs Runtime (Overriding).',
    '4. Abstraction: Hiding internal logic via Abstract Class / Interface.',
    '• Quick Viva Checkpoints:',
    '- Abstract class can have constructors & state; Interface cannot.',
    '- Dynamic method dispatch resolves overridden methods at runtime.',
    '- Use super() to invoke parent constructor on the first line.',
  ],
});

export const SAMPLE_DSA_LAB_URL = buildNotebookSvgDataUrl({
  badge: 'LAB & QUIZ',
  courseCode: 'CSE 1203 · 1st Year 2nd Sem',
  title: 'Data Structures & BST',
  subtitle: 'Time Complexity, Stacks & Binary Search Trees',
  accentColor: '#0284c7',
  lines: [
    '• Asymptotic Complexity Reference:',
    '1. Binary Search on sorted array: O(log n) worst case.',
    '2. Stack Push / Pop & Queue Enqueue / Dequeue: O(1) time.',
    '3. Balanced BST Search / Insert / Delete: O(log n) average.',
    '• BST Traversal Rules:',
    '- Inorder (Left -> Root -> Right) prints BST in sorted order.',
    '- Preorder (Root -> Left -> Right) helps clone tree structure.',
    '- Postorder (Left -> Right -> Root) safely frees tree nodes.',
    '- Skewed BST degrades search complexity to O(n).',
  ],
});
