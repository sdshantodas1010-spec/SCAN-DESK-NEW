import { ScanDocument } from '../types/scanner';
import { DEFAULT_WATERMARK } from '../utils/imageProcessing';
import { SAMPLE_DSA_LAB_URL, SAMPLE_OOP_NOTE_URL } from '../utils/studentSamplePages';

const NOW = Date.now();

export const INITIAL_DOCUMENTS: ScanDocument[] = [
  {
    id: 'doc-student-oop-notes',
    title: 'CSE 1201 · OOP Polymorphism Notes',
    category: 'Notes',
    createdAt: NOW - 1000 * 60 * 35,
    updatedAt: NOW - 1000 * 60 * 35,
    pages: [
      {
        id: 'page-oop-1',
        originalUrl: SAMPLE_OOP_NOTE_URL,
        croppedUrl: SAMPLE_OOP_NOTE_URL,
        processedUrl: SAMPLE_OOP_NOTE_URL,
        corners: [
          { x: 0.04, y: 0.04 },
          { x: 0.96, y: 0.04 },
          { x: 0.96, y: 0.96 },
          { x: 0.04, y: 0.96 },
        ],
        rotation: 0,
        filter: 'original',
        brightness: 0,
        contrast: 0,
        signatures: [],
        watermark: { ...DEFAULT_WATERMARK },
        ocrText: [
          'CSE 1201 · Object-Oriented Programming (1st Year 2nd Semester)',
          'Encapsulation binds private data fields with controlled getter and setter methods.',
          'Inheritance lets a subclass extend a superclass using extends and call parent constructors via super().',
          'Compile-time polymorphism uses method overloading (same name, different parameters).',
          'Runtime polymorphism uses method overriding with dynamic method dispatch.',
          'An abstract class can contain both abstract and concrete methods plus constructors, whereas an interface defines a pure contract supporting multiple inheritance.',
        ].join('\n'),
        width: 900,
        height: 1200,
      },
    ],
  },
  {
    id: 'doc-student-dsa-lab',
    title: 'CSE 1203 · Data Structures & BST Sheet',
    category: 'Assignments',
    createdAt: NOW - 1000 * 60 * 60 * 4,
    updatedAt: NOW - 1000 * 60 * 60 * 4,
    pages: [
      {
        id: 'page-dsa-1',
        originalUrl: SAMPLE_DSA_LAB_URL,
        croppedUrl: SAMPLE_DSA_LAB_URL,
        processedUrl: SAMPLE_DSA_LAB_URL,
        corners: [
          { x: 0.04, y: 0.04 },
          { x: 0.96, y: 0.04 },
          { x: 0.96, y: 0.96 },
          { x: 0.04, y: 0.96 },
        ],
        rotation: 0,
        filter: 'original',
        brightness: 0,
        contrast: 0,
        signatures: [],
        watermark: { ...DEFAULT_WATERMARK },
        ocrText: [
          'CSE 1203 · Data Structures & Algorithms I (1st Year 2nd Semester)',
          'Asymptotic analysis: Big-O gives upper bound, Omega gives lower bound, Theta gives tight bound.',
          'Stack follows LIFO (Last-In First-Out) used in recursion and infix-to-postfix evaluation; Queue follows FIFO used in BFS.',
          'In a Binary Search Tree (BST), all left subtree keys are smaller than root and all right subtree keys are greater.',
          'Inorder traversal of a BST outputs keys in ascending sorted order in O(n) time.',
          'Balanced BST search, insert, and delete take O(log n) average time, while a skewed BST degrades to O(n).',
        ].join('\n'),
        width: 900,
        height: 1200,
      },
    ],
  },
];
