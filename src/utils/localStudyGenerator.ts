import {
  StudyExamProfile,
  StudyMcqQuestion,
  StudyPack,
  StudyVivaQuestion,
  StudyWrittenQuestion,
  VivaExamResult,
  VivaQuestionGrade,
  VivaRoundType,
  WrittenExamResult,
  WrittenQuestionGrade,
} from '../types/scanner';

function cleanLine(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

function splitMeaningfulSentences(raw: string): string[] {
  const cleaned = raw
    .replace(/---\s*Page\s*\d+\s*---/gi, '\n')
    .replace(/\r/g, '\n');

  const rawChunks = cleaned
    .split(/\n+|(?<=[.!?।])\s+/)
    .map(cleanLine)
    .filter((s) => {
      const alphaCount = s.replace(/[^a-zA-Z0-9\u0980-\u09FF]/g, '').length;
      return alphaCount >= 14 && s.length <= 280;
    });

  const seen = new Set<string>();
  const unique: string[] = [];
  for (const item of rawChunks) {
    const key = item.toLowerCase().slice(0, 60);
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(item);
    }
  }
  return unique;
}

interface ExtractedPair {
  term: string;
  definition: string;
  sourceSentence: string;
}

function extractKeyPairs(sentences: string[]): ExtractedPair[] {
  const pairs: ExtractedPair[] = [];
  const seenTerms = new Set<string>();

  for (const s of sentences) {
    const sepMatch = s.match(/^([^:->—–]{2,48}?)\s*(?::|->|—|–|-\s+)\s*(.{8,200})$/);
    if (sepMatch) {
      const term = cleanLine(sepMatch[1]);
      const def = cleanLine(sepMatch[2]);
      if (
        term.length >= 2 &&
        term.length <= 48 &&
        def.length >= 8 &&
        !seenTerms.has(term.toLowerCase())
      ) {
        seenTerms.add(term.toLowerCase());
        pairs.push({ term, definition: def, sourceSentence: s });
        continue;
      }
    }

    const defMatch = s.match(
      /^([A-Z\u0980-\u09FF][A-Za-z0-9\u0980-\u09FF\s\-()]{2,42}?)\s+(?:is|are|refers to|means|represents|হলো|বলে)\s+(.{10,180})$/
    );
    if (defMatch) {
      const term = cleanLine(defMatch[1]);
      const def = cleanLine(defMatch[2]);
      if (!seenTerms.has(term.toLowerCase())) {
        seenTerms.add(term.toLowerCase());
        pairs.push({ term, definition: def, sourceSentence: s });
      }
    }
  }

  return pairs;
}

function extractFactTargets(sentences: string[]): Array<{
  sentence: string;
  answer: string;
  questionStem: string;
}> {
  const targets: Array<{ sentence: string; answer: string; questionStem: string }> = [];
  for (const s of sentences) {
    const numMatch = s.match(
      /(\$[0-9,.]+|\d+(?:\.\d+)?%|\b\d{4}\b|\b\d+(?:\.\d+)?\s*(?:days?|hours?|months?|years?|mg|kg|km|ml|pages?|items?|ms|Hz|V|A|mol)\b)/i
    );
    if (numMatch && numMatch[1]) {
      const ans = cleanLine(numMatch[1]);
      const stem = s.replace(numMatch[1], '______');
      if (stem !== s && stem.length >= 20) {
        targets.push({ sentence: s, answer: ans, questionStem: stem });
        continue;
      }
    }

    const capMatch = s.match(/\b([A-Z][a-zA-Z]{3,}(?:\s+[A-Z][a-zA-Z]{2,}){0,2})\b/);
    if (capMatch && capMatch[1]) {
      const ans = capMatch[1];
      const idx = s.indexOf(ans);
      if (idx > 6) {
        const stem = `${s.slice(0, idx)}______${s.slice(idx + ans.length)}`;
        targets.push({ sentence: s, answer: ans, questionStem: stem });
      }
    }
  }
  return targets;
}

function rotateOptions(correct: string, pool: string[], seed: number): {
  options: string[];
  correctIndex: number;
} {
  const distractors = pool
    .filter((p) => p.toLowerCase() !== correct.toLowerCase())
    .slice(0, 3);

  while (distractors.length < 3) {
    const fallbackNum = Number(correct.replace(/[^0-9.]/g, ''));
    if (!Number.isNaN(fallbackNum) && fallbackNum > 0) {
      const factor = [1.25, 0.75, 1.5][distractors.length] || 2;
      const alt = correct.replace(
        String(fallbackNum),
        String(Math.max(1, Math.round(fallbackNum * factor)))
      );
      if (alt !== correct && !distractors.includes(alt)) {
        distractors.push(alt);
        continue;
      }
    }
    const defaults = [
      'None of the stated specifications',
      'Only holds under opposite boundary conditions',
      'Excluded from the primary theorem',
    ];
    const next = defaults[distractors.length] || `Option ${distractors.length + 2}`;
    if (!distractors.includes(next)) distractors.push(next);
  }

  const combined = [correct, ...distractors.slice(0, 3)];
  const shift = seed % 4;
  const options = combined.map((_, idx) => combined[(idx - shift + 4) % 4]);
  const correctIndex = options.indexOf(correct);
  return { options, correctIndex };
}

export function hasEnoughTextForLocalStudy(rawText: string): boolean {
  const meaningful = rawText.replace(/[^a-zA-Z0-9\u0980-\u09FF]/g, '');
  return meaningful.length >= 60;
}

export function buildLocalStudyPack(
  title: string,
  rawText: string,
  requestedCount = 10,
  difficulty: 'mixed' | 'easy' | 'medium' | 'hard' = 'easy',
  examProfile: StudyExamProfile = 'lecture'
): StudyPack {
  const cappedCount = Math.max(5, Math.min(100, requestedCount));
  const sentences = splitMeaningfulSentences(rawText);
  const pairs = extractKeyPairs(sentences);
  const factTargets = extractFactTargets(sentences);

  const overview =
    sentences.slice(0, 3).join(' ') ||
    `Structured university revision notes compiled locally from "${title}".`;

  const feynmanAnalogy = pairs[0]
    ? `Think of "${pairs[0].term}" as the anchor principle of this lecture: ${pairs[0].definition}. Once this mental model clicks, the rest of "${title}" connects into one coherent system.`
    : `Picture "${title}" in 3 layers: first master the fundamental definitions, next trace intermediate mechanisms and relationships, and finally test yourself on analytical exceptions.`;

  const masteryRoadmap = [
    `Step 1: Grasp the ${Math.max(1, pairs.length)} fundamental terms and definitions in Overview.`,
    `Step 2: Connect the ${Math.max(1, Math.min(4, Math.ceil(sentences.length / 3)))} structured note blocks and test memory highlights.`,
    `Step 3: Complete the ${cappedCount}-question practice set and validate understanding in Exam Hall.`,
  ];

  const keyTakeaways = (
    sentences.length >= 4
      ? sentences.slice(0, 5)
      : sentences.length > 0
      ? sentences
      : [overview]
  ).map((s) => (s.length > 150 ? `${s.slice(0, 147)}...` : s));

  const chunkSize = Math.max(2, Math.ceil(sentences.length / 3));
  const organizedNotes: StudyPack['organizedNotes'] = [];
  for (let i = 0; i < sentences.length && organizedNotes.length < 4; i += chunkSize) {
    const slice = sentences.slice(i, i + chunkSize);
    if (slice.length === 0) break;
    const firstPair = pairs.find((p) => slice.includes(p.sourceSentence));
    organizedNotes.push({
      heading: firstPair
        ? `${firstPair.term} & Key Principles`
        : `Section ${organizedNotes.length + 1}: Core Concepts`,
      bullets: slice.slice(0, 5),
      highlight:
        slice.length > 1
          ? `Key takeaway: ${slice[0].slice(0, 95)}${slice[0].length > 95 ? '...' : ''}`
          : undefined,
    });
  }

  const keyTerms = pairs.slice(0, 8).map((p) => ({
    term: p.term,
    definition: p.definition,
  }));

  const flashcards =
    keyTerms.length >= 3
      ? keyTerms.slice(0, 6).map((kt) => ({
          front: `Define "${kt.term}" in the context of ${title}`,
          back: kt.definition,
        }))
      : sentences.slice(0, 5).map((s, idx) => ({
          front: `Core Concept #${idx + 1} (${title})`,
          back: s,
        }));

  const mcqs: StudyMcqQuestion[] = [];
  const defPool = pairs.map((p) => p.definition);
  const answerPool = factTargets.map((f) => f.answer);

  pairs.forEach((p, idx) => {
    if (mcqs.length >= cappedCount) return;
    const { options, correctIndex } = rotateOptions(p.definition, defPool, idx + 1);
    const diff: 'easy' | 'medium' | 'hard' =
      difficulty === 'mixed'
        ? idx % 3 === 0
          ? 'easy'
          : idx % 3 === 1
          ? 'medium'
          : 'hard'
        : difficulty;

    const questionStem =
      diff === 'easy'
        ? `Fundamental check: Which definition accurately describes "${p.term}"?`
        : diff === 'hard'
        ? `Analytical synthesis: In "${title}", which statement rigorously characterizes "${p.term}" without distortion?`
        : `Conceptual check: How does "${p.term}" function according to your lecture notes?`;

    mcqs.push({
      id: `local-mcq-pair-${Date.now()}-${idx}`,
      question: questionStem,
      options,
      correctIndex,
      explanation: `Verified directly from your notes: "${p.sourceSentence}"`,
      difficulty: diff,
      topic: p.term,
      questionType: diff === 'easy' ? 'recall' : diff === 'hard' ? 'exception' : 'concept',
      bloomLevel: diff === 'easy' ? 'Knowledge' : diff === 'hard' ? 'Analysis' : 'Comprehension',
      sourceProof: p.sourceSentence.slice(0, 140),
      hint: `Focus on how "${p.term}" is defined in your notes (${p.definition.slice(0, 28)}...).`,
    });
  });

  factTargets.forEach((ft, idx) => {
    if (mcqs.length >= cappedCount) return;
    if (mcqs.some((m) => m.explanation.includes(ft.sentence))) return;
    const { options, correctIndex } = rotateOptions(ft.answer, answerPool, idx + 2);
    const diff: 'easy' | 'medium' | 'hard' = difficulty === 'mixed' ? 'medium' : difficulty;
    mcqs.push({
      id: `local-mcq-fact-${Date.now()}-${idx}`,
      question: `Complete the university note statement (${title}): ${ft.questionStem}`,
      options,
      correctIndex,
      explanation: `Complete statement: "${ft.sentence}"`,
      difficulty: diff,
      topic: title,
      questionType: diff === 'hard' ? 'scenario' : 'concept',
      bloomLevel: diff === 'hard' ? 'Analysis' : 'Application',
      sourceProof: ft.sentence.slice(0, 140),
      hint: `Check the exact value or technical phrase stated around "${ft.questionStem.slice(0, 32)}...".`,
    });
  });

  if (mcqs.length < Math.min(cappedCount, sentences.length) && sentences.length >= 2) {
    sentences.forEach((s, idx) => {
      if (mcqs.length >= cappedCount) return;
      if (mcqs.some((m) => m.explanation.includes(s))) return;
      const { options, correctIndex } = rotateOptions(
        s,
        sentences.filter((other) => other !== s),
        idx
      );
      const diff: 'easy' | 'medium' | 'hard' = difficulty === 'mixed' ? 'easy' : difficulty;
      mcqs.push({
        id: `local-mcq-comp-${Date.now()}-${idx}`,
        question: `Which statement is directly supported by "${title}"?`,
        options,
        correctIndex,
        explanation: `Directly stated in the source material: "${s}"`,
        difficulty: diff,
        topic: 'Lecture Comprehension',
        questionType: 'recall',
        bloomLevel: 'Knowledge',
        sourceProof: s.slice(0, 140),
        hint: `Look for the statement matching the exact logic of your lecture notes.`,
      });
    });
  }

  return {
    title,
    subject: 'Offline Course Revision',
    language: /[\u0980-\u09FF]/.test(rawText) ? 'Bengali / Bilingual' : 'English',
    examProfile,
    overview,
    feynmanAnalogy,
    masteryRoadmap,
    keyTakeaways,
    organizedNotes,
    keyTerms,
    flashcards,
    mcqs,
    activeDifficulty: difficulty,
    difficultySets: { [difficulty]: mcqs },
    generatedAt: Date.now(),
  };
}

export function buildLocalWrittenExam(
  title: string,
  rawText: string,
  requestedCount = 4,
  difficulty: 'mixed' | 'easy' | 'medium' | 'hard' = 'medium',
  formatMix: 'mixed' | 'short' | 'analytical' = 'mixed'
): { title: string; totalMarks: number; questions: StudyWrittenQuestion[] } {
  const safeCount = Math.max(2, Math.min(8, requestedCount));
  const sentences = splitMeaningfulSentences(rawText);
  const pairs = extractKeyPairs(sentences);
  const questions: StudyWrittenQuestion[] = [];

  pairs.forEach((p, idx) => {
    if (questions.length >= safeCount) return;
    const diff: 'easy' | 'medium' | 'hard' =
      difficulty === 'mixed'
        ? idx % 3 === 0
          ? 'easy'
          : idx % 3 === 1
          ? 'medium'
          : 'hard'
        : difficulty;
    const fmt: StudyWrittenQuestion['format'] =
      formatMix === 'short'
        ? 'short'
        : formatMix === 'analytical'
        ? 'analytical'
        : diff === 'easy'
        ? 'short'
        : 'analytical';
    const marks = fmt === 'short' ? 4 : 7;

    const prompt =
      diff === 'easy'
        ? `Define "${p.term}" clearly and explain its primary significance in ${title}.`
        : diff === 'hard'
        ? `Critically analyze "${p.term}" in ${title}: explain its underlying mechanism, key constraints, and how it interacts with related concepts.`
        : `Explain "${p.term}" with clear reasoning and illustrate how it operates within ${title}.`;

    const keywords = p.definition
      .split(/[,;.]+/)
      .map((k) => cleanLine(k))
      .filter((k) => k.length >= 6)
      .slice(0, 4);

    questions.push({
      id: `local-wq-${Date.now()}-${idx}`,
      question: prompt,
      marks,
      difficulty: diff,
      topic: p.term,
      format: fmt,
      expectedPoints:
        keywords.length > 0 ? keywords : [p.term, p.definition.slice(0, 75)],
      modelAnswer: `${p.term}: ${p.definition}. (${p.sourceSentence})`,
      hint: `Start with a crisp definition of "${p.term}", then connect it to the main principle.`,
    });
  });

  sentences.forEach((s, idx) => {
    if (questions.length >= safeCount) return;
    if (questions.some((q) => q.modelAnswer.includes(s))) return;
    const diff: 'easy' | 'medium' | 'hard' =
      difficulty === 'mixed' ? (idx % 2 === 0 ? 'easy' : 'medium') : difficulty;
    const fmt: StudyWrittenQuestion['format'] =
      formatMix === 'analytical' ? 'analytical' : 'short';
    const marks = fmt === 'short' ? 4 : 6;
    const keySlice = s.split(/\s+/).slice(0, 6).join(' ');

    questions.push({
      id: `local-wq-s-${Date.now()}-${idx}`,
      question:
        diff === 'hard'
          ? `Discuss and justify the principle behind: "${keySlice}..." as presented in ${title}.`
          : `Briefly explain the core concept related to "${keySlice}..." from ${title}.`,
      marks,
      difficulty: diff,
      topic: title,
      format: fmt,
      expectedPoints: s
        .split(/\s+/)
        .filter((w) => w.replace(/[^a-zA-Z0-9\u0980-\u09FF]/g, '').length >= 5)
        .slice(0, 4),
      modelAnswer: s,
      hint: `Cover the exact rule and reason stated around "${keySlice}".`,
    });
  });

  if (questions.length === 0) {
    for (let i = 0; i < Math.min(3, safeCount); i++) {
      const diff: 'easy' | 'medium' | 'hard' =
        difficulty === 'mixed' ? (i === 0 ? 'easy' : i === 1 ? 'medium' : 'hard') : difficulty;
      questions.push({
        id: `local-wq-gen-${Date.now()}-${i}`,
        question:
          i === 0
            ? `Define the foundational concepts and core terminology of "${title}".`
            : i === 1
            ? `Compare and explain the main mechanisms or principles discussed in "${title}".`
            : `Analyze a practical problem, boundary condition, or real-world application of "${title}".`,
        marks: i === 0 ? 4 : 6,
        difficulty: diff,
        topic: title,
        format: i === 0 ? 'short' : 'analytical',
        expectedPoints: ['Core definitions', 'Logical explanation', 'Concrete example'],
        modelAnswer: `A full-credit answer clearly defines the key concepts of ${title}, explains cause-and-effect relationships, and supports the explanation with a concrete example.`,
        hint: 'Organize your response into Definition -> Mechanism -> Example.',
      });
    }
  }

  const totalMarks = questions.reduce((sum, q) => sum + q.marks, 0);
  return { title, totalMarks, questions };
}

export function gradeWrittenExamOffline(
  questions: StudyWrittenQuestion[],
  answers: Record<string, string>
): WrittenExamResult {
  const stopWords = new Set([
    'about', 'above', 'after', 'which', 'their', 'there', 'these', 'those',
    'where', 'being', 'between', 'under', 'using', 'based', 'within', 'from',
    'with', 'that', 'this', 'have', 'into', 'they', 'when', 'what', 'also',
  ]);

  const extractTokens = (text: string): string[] =>
    Array.from(
      new Set(
        text
          .toLowerCase()
          .split(/[^a-z0-9\u0980-\u09FF]+/)
          .filter((w) => w.length >= 4 && !stopWords.has(w))
      )
    );

  const grades: WrittenQuestionGrade[] = questions.map((q) => {
    const studentAns = (answers[q.id] || '').trim();
    if (!studentAns) {
      return {
        questionId: q.id,
        marksAwarded: 0,
        maxMarks: q.marks,
        verdict: 'Needs Improvement',
        strengths: [],
        deductions: ['Left blank — no written response submitted.'],
        examinerRemark: 'Unattempted question receives 0 marks.',
        modelAnswer: q.modelAnswer,
        improvementTip: 'Attempt even key definitions or partial steps to earn partial credit.',
      };
    }

    const expectedTokens = extractTokens(
      `${q.modelAnswer} ${q.expectedPoints.join(' ')}`
    );
    const studentTokens = new Set(extractTokens(studentAns));
    const matched = expectedTokens.filter((t) => studentTokens.has(t));
    const tokenCoverage =
      expectedTokens.length > 0 ? matched.length / Math.min(expectedTokens.length, 10) : 0.6;
    const wordCount = studentAns.split(/\s+/).length;
    const depthBoost = wordCount >= 28 ? 0.2 : wordCount >= 14 ? 0.1 : 0;
    const ratio = Math.min(1, tokenCoverage * 0.85 + depthBoost);
    const rawMarks = q.marks * ratio;
    const marksAwarded = Math.max(
      0.5,
      Math.min(q.marks, Math.round(rawMarks * 2) / 2)
    );
    const pct = marksAwarded / q.marks;

    const verdict: WrittenQuestionGrade['verdict'] =
      pct >= 0.9
        ? 'Full Credit'
        : pct >= 0.7
        ? 'Strong Answer'
        : pct >= 0.4
        ? 'Partial Credit'
        : 'Needs Improvement';

    const missingPoints = q.expectedPoints.filter((pt) => {
      const ptTokens = extractTokens(pt);
      return ptTokens.length > 0 && ptTokens.every((t) => !studentTokens.has(t));
    });

    return {
      questionId: q.id,
      marksAwarded,
      maxMarks: q.marks,
      verdict,
      strengths:
        matched.length > 0
          ? [`Covered key concepts: ${matched.slice(0, 4).join(', ')}`]
          : ['Provided a relevant descriptive attempt.'],
      deductions:
        missingPoints.length > 0
          ? [`Missed rubric checkpoint(s): ${missingPoints.slice(0, 2).join('; ')}`]
          : pct < 1
          ? ['Could include sharper technical terminology or an explicit example.']
          : [],
      examinerRemark:
        pct >= 0.85
          ? 'Offline rubric check: strong alignment with expected key concepts.'
          : 'Offline rubric check: partial credit awarded for core relevance; expand missing points for full marks.',
      modelAnswer: q.modelAnswer,
      improvementTip:
        'Structure university written answers with a crisp opening definition, core mechanism, and a concrete example.',
    };
  });

  const totalAwarded =
    Math.round(grades.reduce((s, g) => s + g.marksAwarded, 0) * 2) / 2;
  const totalMax = grades.reduce((s, g) => s + g.maxMarks, 0);
  const percentage = totalMax > 0 ? Math.round((totalAwarded / totalMax) * 100) : 0;
  const letterGrade =
    percentage >= 80
      ? 'A+'
      : percentage >= 75
      ? 'A'
      : percentage >= 70
      ? 'A-'
      : percentage >= 65
      ? 'B+'
      : percentage >= 60
      ? 'B'
      : percentage >= 55
      ? 'B-'
      : percentage >= 50
      ? 'C+'
      : percentage >= 45
      ? 'C'
      : percentage >= 40
      ? 'D'
      : 'F';

  return {
    totalAwarded,
    totalMax,
    percentage,
    letterGrade,
    overallVerdict: `Evaluated ${grades.length} written answer(s) using Offline Rubric Grading: ${totalAwarded}/${totalMax} (${percentage}%).`,
    grades,
    gradedAt: Date.now(),
  };
}

export function buildLocalVivaQuestions(
  title: string,
  rawText: string,
  count = 5,
  difficulty: 'mixed' | 'easy' | 'medium' | 'hard' = 'medium',
  vivaType: VivaRoundType = 'theory'
): { title: string; totalMarks: number; questions: StudyVivaQuestion[] } {
  const safeCount = Math.max(2, Math.min(10, count));
  const sentences = splitMeaningfulSentences(rawText);
  const pairs = extractKeyPairs(sentences);
  const questions: StudyVivaQuestion[] = [];

  pairs.forEach((p, idx) => {
    if (questions.length >= safeCount) return;
    const diff: 'easy' | 'medium' | 'hard' =
      difficulty === 'mixed'
        ? idx % 3 === 0
          ? 'easy'
          : idx % 3 === 1
          ? 'medium'
          : 'hard'
        : difficulty;
    const prompt =
      vivaType === 'lab_practical'
        ? `In your practical work on ${title}, how would you apply or demonstrate "${p.term}", and what breaks if it is misused?`
        : vivaType === 'rapid_fire'
        ? `Quickly in 2 sentences: what is "${p.term}" and why does it matter in ${title}?`
        : diff === 'hard'
        ? `Board question: Explain "${p.term}" in ${title}, and defend when it holds versus what edge-case misconception students often make.`
        : `Tell the Viva Board: what do you understand by "${p.term}" in ${title}?`;

    const keywords = p.definition
      .split(/[,;.]+/)
      .map((k) => cleanLine(k))
      .filter((k) => k.length >= 5)
      .slice(0, 4);

    questions.push({
      id: `local-vq-${Date.now()}-${idx}`,
      question: prompt,
      marks: vivaType === 'rapid_fire' ? 2 : 4,
      difficulty: diff,
      topic: p.term,
      vivaType,
      keyPointsToMention:
        keywords.length > 0 ? keywords : [p.term, p.definition.slice(0, 70)],
      idealVivaAnswer: `${p.term} refers to ${p.definition}. Practically, ${p.sourceSentence}`,
      followUpTrap: `What happens in the opposite condition or if an edge case violates "${p.term}"?`,
      hint: `Give a crisp 1-sentence definition of "${p.term}" first, then state one concrete example.`,
    });
  });

  if (questions.length === 0) {
    const prompts = [
      `Give a 2-sentence overview of "${title}" — what problem does it solve?`,
      `Explain the most important core mechanism or rule in "${title}" and why it works.`,
      `Give one real coursework or lab example applying "${title}".`,
      `What is a common mistake or edge case students make in "${title}" during exams?`,
      `Compare two key concepts or methods inside "${title}".`,
    ];
    for (let i = 0; i < Math.min(safeCount, prompts.length); i++) {
      const diff: 'easy' | 'medium' | 'hard' =
        difficulty === 'mixed'
          ? i === 0
            ? 'easy'
            : i < 3
            ? 'medium'
            : 'hard'
          : difficulty;
      questions.push({
        id: `local-vq-gen-${Date.now()}-${i}`,
        question: prompts[i],
        marks: vivaType === 'rapid_fire' ? 2 : 4,
        difficulty: diff,
        topic: title,
        vivaType,
        keyPointsToMention: ['Clear definition', 'Why/How reasoning', 'Concrete example'],
        idealVivaAnswer: `In ${title}, start directly with the core concept, explain the underlying reason concisely, and finish with a specific example.`,
        followUpTrap: 'Can you prove or trace that with a concrete input or case?',
        hint: 'Answer in 3 crisp beats: Definition -> Reason -> Example.',
      });
    }
  }

  const totalMarks = questions.reduce((s, q) => s + q.marks, 0);
  return { title, totalMarks, questions };
}

export function gradeVivaOffline(
  questions: StudyVivaQuestion[],
  answers: Record<string, string>
): VivaExamResult {
  const stopWords = new Set([
    'about', 'above', 'after', 'which', 'their', 'there', 'these', 'those',
    'where', 'being', 'between', 'under', 'using', 'based', 'within', 'from',
    'with', 'that', 'this', 'have', 'into', 'they', 'when', 'what', 'also',
  ]);

  const extractTokens = (text: string): string[] =>
    Array.from(
      new Set(
        text
          .toLowerCase()
          .split(/[^a-z0-9\u0980-\u09FF]+/)
          .filter((w) => w.length >= 4 && !stopWords.has(w))
      )
    );

  const grades: VivaQuestionGrade[] = questions.map((q) => {
    const ans = (answers[q.id] || '').trim();
    if (!ans) {
      return {
        questionId: q.id,
        marksAwarded: 0,
        maxMarks: q.marks,
        verdict: 'Weak',
        clarityScore: 1,
        depthScore: 1,
        whatWorked: [],
        missingPoints: ['No oral/typed viva response was provided.'],
        examinerFeedback: 'Skipped during the Viva Board round (0 marks).',
        idealVivaAnswer: q.idealVivaAnswer,
        nextCounterQuestion: q.followUpTrap,
      };
    }

    const expected = extractTokens(
      `${q.idealVivaAnswer} ${q.keyPointsToMention.join(' ')}`
    );
    const given = new Set(extractTokens(ans));
    const matched = expected.filter((t) => given.has(t));
    const coverage =
      expected.length > 0 ? matched.length / Math.min(expected.length, 8) : 0.65;
    const words = ans.split(/\s+/).length;
    const ratio = Math.min(1, coverage * 0.8 + (words >= 18 ? 0.22 : words >= 8 ? 0.12 : 0));
    const marksAwarded = Math.max(
      0.5,
      Math.min(q.marks, Math.round(q.marks * ratio * 2) / 2)
    );
    const pct = marksAwarded / q.marks;
    const verdict: VivaQuestionGrade['verdict'] =
      pct >= 0.88 ? 'Distinction' : pct >= 0.68 ? 'Confident' : pct >= 0.38 ? 'Partial' : 'Weak';

    const missing = q.keyPointsToMention.filter((pt) => {
      const toks = extractTokens(pt);
      return toks.length > 0 && toks.every((t) => !given.has(t));
    });

    return {
      questionId: q.id,
      marksAwarded,
      maxMarks: q.marks,
      verdict,
      clarityScore: Math.max(3, Math.min(10, Math.round(pct * 9 + 1))),
      depthScore: Math.max(2, Math.min(10, Math.round(pct * 8 + 1))),
      whatWorked:
        matched.length > 0
          ? [`Mentioned key terms: ${matched.slice(0, 4).join(', ')}`]
          : ['Directly attempted the board question.'],
      missingPoints:
        missing.length > 0
          ? [`Board expected you to mention: ${missing.slice(0, 2).join('; ')}`]
          : pct < 1
          ? ['Add a crisp 1-line example to defend your answer with full confidence.']
          : [],
      examinerFeedback:
        pct >= 0.82
          ? 'Confident viva defense covering the core principle cleanly.'
          : 'Partial credit: right direction, but sharpen the exact technical reasoning.',
      idealVivaAnswer: q.idealVivaAnswer,
      nextCounterQuestion: q.followUpTrap,
    };
  });

  const totalAwarded =
    Math.round(grades.reduce((s, g) => s + g.marksAwarded, 0) * 2) / 2;
  const totalMax = grades.reduce((s, g) => s + g.maxMarks, 0);
  const percentage = totalMax > 0 ? Math.round((totalAwarded / totalMax) * 100) : 0;
  const letterGrade =
    percentage >= 80
      ? 'A+'
      : percentage >= 75
      ? 'A'
      : percentage >= 70
      ? 'A-'
      : percentage >= 65
      ? 'B+'
      : percentage >= 60
      ? 'B'
      : percentage >= 55
      ? 'B-'
      : percentage >= 50
      ? 'C+'
      : percentage >= 45
      ? 'C'
      : percentage >= 40
      ? 'D'
      : 'F';

  return {
    totalAwarded,
    totalMax,
    percentage,
    letterGrade,
    overallBoardRemark: `Viva Board evaluation complete: ${totalAwarded}/${totalMax} (${percentage}%). Focus on direct definitions followed by why/how reasoning.`,
    grades,
    gradedAt: Date.now(),
  };
}
