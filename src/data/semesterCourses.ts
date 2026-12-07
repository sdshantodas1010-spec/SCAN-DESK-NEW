export interface CourseTopic {
  id: string;
  title: string;
  shortDesc: string;
  keyPoints: string[];
  content: string;
}

export interface SemesterCourse {
  id: string;
  code: string;
  title: string;
  credits: string;
  summary: string;
  topics: CourseTopic[];
}

export const FIRST_YEAR_SECOND_SEM_COURSES: SemesterCourse[] = [
  {
    id: 'cse-1201',
    code: 'CSE 1201',
    title: 'Object-Oriented Programming (OOP)',
    credits: '3.0 Credits',
    summary: 'Classes, constructors, encapsulation, inheritance, polymorphism, interfaces & exceptions.',
    topics: [
      {
        id: 'cse1201-classes',
        title: 'Classes, Objects, Constructors & Encapsulation',
        shortDesc: 'Blueprints, constructors, this keyword, access modifiers & getters/setters',
        keyPoints: [
          'Class vs Object memory allocation',
          'Default vs Parameterized vs Copy Constructors',
          'Access modifiers: private, protected, public',
          'Data hiding with encapsulation',
        ],
        content: `Course: CSE 1201 — Object-Oriented Programming (1st Year 2nd Semester)
Topic: Classes, Objects, Constructors & Encapsulation

1. Class and Object:
- A class is a user-defined blueprint specifying attributes (fields) and behaviors (methods). An object is a concrete runtime instance allocated on the heap.
- Example: Student s1 = new Student("Nabil", 102); calls the constructor immediately after memory allocation.

2. Constructors & Overloading:
- A constructor shares the exact class name and has no return type (not even void).
- Default constructor is auto-provided only if no explicit constructor exists.
- Constructor chaining uses this(...) as the first statement to reuse initialization logic cleanly.
- The "this" reference points to the current calling object and resolves shadowing between parameters and instance fields (this.roll = roll).

3. Encapsulation & Access Control:
- Encapsulation bundles fields and methods inside a single unit while hiding internal representation via private modifiers.
- Controlled access through public getters/setters lets you validate invariants (e.g., rejecting negative CGPA or invalid marks).
- static fields belong to the class once (shared across all objects); static methods cannot directly access non-static instance members.`,
      },
      {
        id: 'cse1201-inheritance',
        title: 'Inheritance, Method Overriding & super',
        shortDesc: 'IS-A relationship, constructor order, overriding rules & final keyword',
        keyPoints: [
          'Single, Multilevel & Hierarchical Inheritance',
          'Constructor execution order (Parent -> Child)',
          'super() vs super.method()',
          'Method Overloading vs Overriding',
        ],
        content: `Course: CSE 1201 — Object-Oriented Programming (1st Year 2nd Semester)
Topic: Inheritance, Method Overriding & super

1. Inheritance (IS-A Relationship):
- Subclass inherits non-private members from superclass using extends (Java) or : public Base (C++).
- Promotes code reuse and hierarchical modeling (e.g., Person -> Student -> GraduateStudent).
- Subclass constructors implicitly call the parent no-arg constructor first unless super(...) explicitly invokes a parameterized parent constructor.

2. Method Overriding vs Overloading:
- Overloading (Compile-time): Same method name, different parameter list (count/type/order) within the same class or subclass.
- Overriding (Runtime): Subclass provides a specific implementation for a method already defined in the parent with the exact same signature and compatible return type.
- Access level in an overriding method cannot be more restrictive than the parent method (e.g., public cannot become private).
- static, private, and final methods cannot be overridden because they are resolved at compile time or locked against modification.

3. Using super & final:
- super.display() calls the hidden parent version of an overridden method.
- final variable = constant; final method = cannot override; final class = cannot be inherited (e.g., String).`,
      },
      {
        id: 'cse1201-polymorphism',
        title: 'Polymorphism, Abstract Classes & Interfaces',
        shortDesc: 'Dynamic dispatch, upcasting, pure contracts & multiple inheritance',
        keyPoints: [
          'Upcasting & Dynamic Method Dispatch',
          'Abstract Class vs Interface differences',
          'Multiple inheritance via Interfaces',
          'Compile-time vs Runtime binding',
        ],
        content: `Course: CSE 1201 — Object-Oriented Programming (1st Year 2nd Semester)
Topic: Polymorphism, Abstract Classes & Interfaces

1. Runtime Polymorphism & Dynamic Dispatch:
- Upcasting: Parent ref = new Child(); Reference type is Parent (decides visible methods at compile time), actual object type is Child (decides which overridden version executes at runtime).
- This mechanism is called Dynamic Method Dispatch (or virtual table dispatch in C++).

2. Abstract Class:
- Declared with abstract keyword; cannot be instantiated directly with new.
- Can contain abstract methods (no body) AND concrete methods, instance fields, static members, and constructors (executed when a concrete child object is created).

3. Interface:
- Defines a pure behavioral contract ("CAN-DO" capability such as Comparable or Printable).
- A class can implement multiple interfaces simultaneously, solving the diamond ambiguity of multiple class inheritance.
- In modern Java, interface fields are implicitly public static final, and interfaces can provide default/static helper methods.`,
      },
      {
        id: 'cse1201-exceptions',
        title: 'Exception Handling & File I/O',
        shortDesc: 'try-catch-finally, checked vs unchecked exceptions, throw/throws & streams',
        keyPoints: [
          'Checked vs Unchecked Exceptions',
          'try / catch / finally & try-with-resources',
          'throw vs throws keywords',
          'Custom Exception classes',
        ],
        content: `Course: CSE 1201 — Object-Oriented Programming (1st Year 2nd Semester)
Topic: Exception Handling & File I/O

1. Exception Hierarchy:
- Throwable splits into Error (JVM/hardware failure, unrecoverable) and Exception.
- Checked Exceptions (IOException, SQLException): Verified by compiler; must be handled with try-catch or declared via throws.
- Unchecked / Runtime Exceptions (ArithmeticException, NullPointerException, ArrayIndexOutOfBoundsException): Checked at runtime, typically programming bugs.

2. try-catch-finally & Resource Cleanup:
- Specific catch blocks must precede general Exception blocks.
- finally always runs (whether exception occurs or not) for closing files/sockets—unless System.exit(0) terminates the JVM.
- try-with-resources automatically closes AutoCloseable streams cleanly.

3. throw vs throws:
- "throw" explicitly creates and raises one exception object inside a method body (throw new InvalidMarksException("Out of range")).
- "throws" appears in a method signature to declare exceptions that callers must handle.`,
      },
    ],
  },
  {
    id: 'cse-1203',
    code: 'CSE 1203',
    title: 'Data Structures & Algorithms I',
    credits: '3.0 Credits',
    summary: 'Asymptotic complexity, linked lists, stacks, queues, binary trees, BST & sorting.',
    topics: [
      {
        id: 'cse1203-complexity',
        title: 'Asymptotic Analysis (Big-O, Ω, Θ) & Recurrence',
        shortDesc: 'Growth rates, loop time analysis, space complexity & Master Theorem basics',
        keyPoints: [
          'O (upper), Ω (lower), Θ (tight) bounds',
          'Common growth hierarchy: O(1) < O(log n) < O(n) < O(n log n) < O(n^2)',
          'Amortized analysis & space-time trade-off',
          'Recurrence relations for Divide & Conquer',
        ],
        content: `Course: CSE 1203 — Data Structures & Algorithms I (1st Year 2nd Semester)
Topic: Asymptotic Analysis & Recurrence Relations

1. Asymptotic Notations:
- Big-O, O(g(n)): Asymptotic upper bound (worst-case growth): f(n) <= c * g(n) for all n >= n0.
- Omega, Ω(g(n)): Asymptotic lower bound (best-case minimum work): f(n) >= c * g(n).
- Theta, Θ(g(n)): Tight bound when upper and lower bounds match asymptotically.

2. Growth Hierarchy & Loop Analysis:
- Fast to slow: O(1) < O(log n) < O(√n) < O(n) < O(n log n) < O(n^2) < O(2^n) < O(n!).
- A loop halving or doubling its index (i *= 2) runs in O(log n).
- Two nested loops each up to n give O(n^2), whereas sequential independent loops add: O(n) + O(n^2) = O(n^2).

3. Divide & Conquer Recurrences:
- Binary Search: T(n) = T(n/2) + O(1) => Θ(log n).
- Merge Sort: T(n) = 2T(n/2) + Θ(n) => Θ(n log n).`,
      },
      {
        id: 'cse1203-lists',
        title: 'Arrays & Linked Lists (Singly, Doubly, Circular)',
        shortDesc: 'Contiguous vs pointer memory, insertion/deletion complexities & two-pointer tricks',
        keyPoints: [
          'Array O(1) random access vs O(n) middle insert',
          'Singly vs Doubly Linked List overhead',
          'Insertion/Deletion at Head, Tail & Middle',
          'Cycle detection (Floyd fast/slow pointers)',
        ],
        content: `Course: CSE 1203 — Data Structures & Algorithms I (1st Year 2nd Semester)
Topic: Arrays & Linked Lists

1. Array vs Linked List:
- Arrays use contiguous memory: O(1) index access, great cache locality, fixed size (dynamic arrays double capacity in O(1) amortized append), O(n) insert/delete in middle due to shifting.
- Linked Lists store nodes with data + next pointer: dynamic size, O(1) insert/delete when node reference is known, O(n) sequential search/indexing, extra pointer memory per node.

2. Variants:
- Singly Linked List: Forward traversal only; deleting tail still requires O(n) to find predecessor unless tail pointer + doubly linked.
- Doubly Linked List: prev + next pointers allow O(1) deletion of an arbitrary known node and bidirectional traversal.
- Circular Linked List: Last node points back to head; ideal for round-robin CPU scheduling.

3. Classic Linked List Algorithms:
- Finding middle node in one pass: slow moves 1 step, fast moves 2 steps.
- Floyd Cycle Detection: if fast meets slow, a loop exists in O(n) time and O(1) extra space.`,
      },
      {
        id: 'cse1203-stack-queue',
        title: 'Stacks, Queues & Polish Notation',
        shortDesc: 'LIFO/FIFO, circular queue, infix-to-postfix conversion & expression evaluation',
        keyPoints: [
          'Stack (LIFO): push, pop, peek in O(1)',
          'Queue (FIFO) & Circular Queue modular arithmetic',
          'Infix -> Postfix operator precedence rules',
          'Call stack & balanced parentheses checking',
        ],
        content: `Course: CSE 1203 — Data Structures & Algorithms I (1st Year 2nd Semester)
Topic: Stacks, Queues & Expression Evaluation

1. Stack (LIFO — Last-In First-Out):
- Core operations push, pop, peek run in O(1). Overflow occurs on full fixed array; Underflow on popping empty stack.
- Applications: Function call stack & recursion, undo/redo history, balanced brackets verification, and DFS traversal.

2. Infix, Prefix & Postfix Evaluation:
- Postfix (Reverse Polish) eliminates parentheses completely.
- Evaluation rule: Scan left-to-right; push operands; on operator, pop B then A, compute (A op B), and push result.

3. Queue & Circular Queue (FIFO — First-In First-Out):
- Enqueue at rear, Dequeue at front in O(1).
- Linear array queues waste freed front slots; Circular Queue fixes this using (rear + 1) % capacity.
- Priority Queue (often implemented with Binary Heap) serves highest-priority item first in O(log n).`,
      },
      {
        id: 'cse1203-bst',
        title: 'Binary Trees, BST Operations & Traversals',
        shortDesc: 'Tree properties, Inorder/Preorder/Postorder/BFS & BST insert/delete cases',
        keyPoints: [
          'Height vs Depth & Full/Complete Binary Tree',
          'DFS (Inorder, Preorder, Postorder) vs BFS (Level-order)',
          'BST Search, Insert & 3 Deletion Cases',
          'Sorted output via Inorder & Skewed worst case O(n)',
        ],
        content: `Course: CSE 1203 — Data Structures & Algorithms I (1st Year 2nd Semester)
Topic: Binary Trees, BST Operations & Traversals

1. Binary Tree Traversals:
- Preorder (Root, Left, Right): Useful for prefix expressions and copying a tree.
- Inorder (Left, Root, Right): Visits keys of a Binary Search Tree in ascending sorted order.
- Postorder (Left, Right, Root): Ideal for deleting nodes safely or evaluating expression trees.
- Level-Order (BFS): Visits level by level using a Queue.

2. Binary Search Tree (BST):
- Property: Every node in left subtree < node.key < every node in right subtree.
- Search & Insert follow a single root-to-leaf path: O(h) time, where h is height (O(log n) if balanced, O(n) if skewed).

3. BST Deletion (3 Cases):
- Case 1 (Leaf node): Remove directly.
- Case 2 (One child): Replace node with its single child.
- Case 3 (Two children): Replace node with its Inorder Successor (smallest key in right subtree) or Inorder Predecessor, then delete that successor.`,
      },
      {
        id: 'cse1203-sorting',
        title: 'Sorting & Searching Algorithms',
        shortDesc: 'Binary Search, Insertion/Selection Sort, Merge Sort & Quick Sort comparison',
        keyPoints: [
          'Binary Search precondition & O(log n) proof',
          'Stable vs In-place sorting properties',
          'Merge Sort O(n log n) guaranteed vs O(n) space',
          'Quick Sort pivot partitioning (avg O(n log n), worst O(n^2))',
        ],
        content: `Course: CSE 1203 — Data Structures & Algorithms I (1st Year 2nd Semester)
Topic: Sorting & Searching Algorithms

1. Searching:
- Linear Search: O(n), works on unsorted arrays.
- Binary Search: O(log n), REQUIRES sorted random-access data; checks mid = low + (high - low) / 2 to avoid integer overflow.

2. Elementary vs Divide-and-Conquer Sorts:
- Insertion Sort: O(n^2) worst case, O(n) best case on nearly sorted arrays, stable and in-place.
- Merge Sort: Always Θ(n log n) (best, average, worst), stable, but requires O(n) auxiliary merge array.
- Quick Sort: Average O(n log n), in-place (O(log n) stack), unstable, worst case O(n^2) on poor pivot choice (e.g., already sorted array choosing first/last element).`,
      },
    ],
  },
  {
    id: 'mat-1201',
    code: 'MAT 1201',
    title: 'Differential Equations & Linear Algebra',
    credits: '3.0 Credits',
    summary: '1st & 2nd order ODEs, Laplace transforms, matrices, rank, eigenvalues & vectors.',
    topics: [
      {
        id: 'mat1201-ode1',
        title: 'First-Order ODEs (Separable, Exact, Linear)',
        shortDesc: 'Integrating factors, exactness condition (∂M/∂y = ∂N/∂x) & Bernoulli equations',
        keyPoints: [
          'Order vs Degree of a Differential Equation',
          'Separable & Homogeneous substitutions',
          'Exact ODE test: My = Nx',
          'Integrating Factor μ(x) = e^(∫P(x)dx)',
        ],
        content: `Course: MAT 1201 — Differential Equations & Linear Algebra (1st Year 2nd Semester)
Topic: First-Order Ordinary Differential Equations (ODEs)

1. Order and Degree:
- Order is the highest derivative present; Degree is the exponent of the highest-order derivative once cleared of radicals/fractions.

2. Exact Equations:
- M(x,y)dx + N(x,y)dy = 0 is exact iff ∂M/∂y = ∂N/∂x. Solution: ∫M dx (y constant) + ∫(terms of N free of x) dy = C.

3. Linear First-Order ODE & Bernoulli:
- Standard form: dy/dx + P(x)y = Q(x).
- Integrating Factor: μ(x) = exp(∫P(x)dx). General solution: y·μ(x) = ∫Q(x)·μ(x)dx + C.
- Bernoulli equation dy/dx + P(x)y = Q(x)y^n reduces to linear ODE via substitution v = y^(1-n).`,
      },
      {
        id: 'mat1201-ode2',
        title: 'Second-Order Linear ODEs (CF & PI)',
        shortDesc: 'Auxiliary equation roots, repeated/complex cases & undetermined coefficients',
        keyPoints: [
          'General solution y = yc (CF) + yp (PI)',
          'Real distinct, equal, and complex roots of auxiliary equation',
          'Wronskian test for linear independence',
          'Undetermined coefficients & resonance case',
        ],
        content: `Course: MAT 1201 — Differential Equations & Linear Algebra (1st Year 2nd Semester)
Topic: Second-Order Linear ODEs

1. Homogeneous Constant-Coefficient Equations (ay'' + by' + cy = 0):
- Form characteristic equation ar^2 + br + c = 0.
- Distinct real roots r1, r2 => yc = C1 e^(r1 x) + C2 e^(r2 x).
- Repeated root r => yc = (C1 + C2 x) e^(rx).
- Complex roots α ± iβ => yc = e^(αx) [C1 cos(βx) + C2 sin(βx)].

2. Non-Homogeneous Equations (ay'' + by' + cy = g(x)):
- Complete solution y = yc + yp, where yc solves homogeneous part and yp is any Particular Integral.
- If the guess for yp duplicates a term in yc, multiply the trial yp by x (or x^2 if double root).`,
      },
      {
        id: 'mat1201-laplace',
        title: 'Laplace Transforms & Initial Value Problems',
        shortDesc: 'Standard transforms, derivative property, shifting theorems & inverse Laplace',
        keyPoints: [
          'L{1}=1/s, L{t^n}=n!/s^(n+1), L{e^(at)}=1/(s-a)',
          'L{sin at}, L{cos at} & First Shifting Theorem',
          'Derivative rule L{y\'\'} = s^2 Y(s) - s y(0) - y\'(0)',
          'Partial fractions for Inverse Laplace',
        ],
        content: `Course: MAT 1201 — Differential Equations & Linear Algebra (1st Year 2nd Semester)
Topic: Laplace Transforms & IVPs

1. Core Laplace Formulas:
- Definition: L{f(t)} = F(s) = ∫[0 to ∞] e^(-st) f(t) dt.
- L{e^(at)} = 1/(s - a); L{t^n} = n! / s^(n+1).
- L{sin(at)} = a / (s^2 + a^2); L{cos(at)} = s / (s^2 + a^2).
- First Shifting Theorem: L{e^(at) f(t)} = F(s - a).

2. Solving IVPs Algebraically:
- L{y'(t)} = sY(s) - y(0).
- L{y''(t)} = s^2 Y(s) - s y(0) - y'(0).
- Applying Laplace converts a differential equation directly into an algebraic equation in Y(s); decompose with partial fractions and invert back to y(t).`,
      },
      {
        id: 'mat1201-eigen',
        title: 'Matrices, Rank, Eigenvalues & Cayley-Hamilton',
        shortDesc: 'Row-echelon rank, linear systems consistency, characteristic polynomial & diagonalization',
        keyPoints: [
          'Rank of matrix & Rouché-Capelli consistency condition',
          'Linear Independence & Basis dimension',
          'Characteristic equation det(A - λI) = 0',
          'Trace = sum of eigenvalues; Det = product of eigenvalues',
        ],
        content: `Course: MAT 1201 — Differential Equations & Linear Algebra (1st Year 2nd Semester)
Topic: Matrices, Rank, Eigenvalues & Eigenvectors

1. Rank & Linear Systems (Ax = b):
- Rank(A) equals the number of non-zero rows in row-echelon form.
- System Ax = b is consistent iff Rank(A) = Rank([A|b]). Unique solution iff Rank(A) = Rank([A|b]) = n (number of unknowns).

2. Eigenvalues & Eigenvectors:
- Non-zero vector v is an eigenvector of square matrix A if Av = λv.
- Solve det(A - λI) = 0 for eigenvalues λ, then solve (A - λI)v = 0 for eigenvectors.
- Key checks: Sum of eigenvalues equals Trace(A); Product of eigenvalues equals det(A).
- Cayley-Hamilton Theorem: Every square matrix satisfies its own characteristic polynomial equation.`,
      },
    ],
  },
  {
    id: 'phy-1201',
    code: 'PHY 1201',
    title: 'Electromagnetism, Optics & Modern Physics',
    credits: '3.0 Credits',
    summary: 'Gauss law, Faraday induction, interference, diffraction, polarization & quantum basics.',
    topics: [
      {
        id: 'phy1201-electrostatics',
        title: 'Electrostatics, Gauss Law & Capacitors',
        shortDesc: 'Electric flux, spherical/cylindrical symmetry & dielectric energy storage',
        keyPoints: [
          'Gauss Law: Φ = ∮ E·dA = q_enclosed / ε0',
          'Electric field inside a hollow conductor = 0',
          'Relation E = -∇V (field points to lower potential)',
          'Dielectric constant κ increases capacitance C = κ C0',
        ],
        content: `Course: PHY 1201 — Electromagnetism, Optics & Modern Physics (1st Year 2nd Semester)
Topic: Electrostatics, Gauss's Law & Capacitors

1. Gauss's Law:
- Net electric flux through any closed Gaussian surface equals q_enclosed / ε0, independent of surface shape.
- For a uniformly charged conducting shell of radius R: E = 0 inside (r < R) and E = kQ/r^2 outside (r > R).

2. Potential & Capacitance:
- Work done moving charge q across potential difference ΔV is W = qΔV. Equipotential surfaces are always perpendicular to electric field lines.
- Parallel plate capacitor: C = ε0 A / d; Energy stored U = 1/2 CV^2 = Q^2 / (2C). Inserting a dielectric of constant κ multiplies C by κ and reduces internal E by 1/κ (when isolated).`,
      },
      {
        id: 'phy1201-magnetism',
        title: 'Biot-Savart Law, Ampere Law & Faraday Induction',
        shortDesc: 'Magnetic fields from currents, Lenz law, self-inductance & Maxwell displacement current',
        keyPoints: [
          'Lorentz force F = q(E + v × B)',
          'Biot-Savart & Ampere Circuital Law',
          'Faraday Law: ε = -dΦ_B / dt (Lenz opposes change)',
          'Energy stored in inductor U = 1/2 L I^2',
        ],
        content: `Course: PHY 1201 — Electromagnetism, Optics & Modern Physics (1st Year 2nd Semester)
Topic: Magnetostatics & Electromagnetic Induction

1. Magnetic Forces & Fields:
- Magnetic force F = q(v × B) is always perpendicular to velocity v, so a pure magnetic field does zero work and changes direction, not speed.
- Long straight wire carrying current I creates B = μ0 I / (2πr). Solenoid interior field: B = μ0 n I.

2. Faraday's & Lenz's Laws:
- Induced EMF equals the negative rate of change of magnetic flux: ε = -N dΦ_B / dt.
- Lenz's Law states the induced current creates a magnetic flux opposing the original change in flux (conservation of energy).`,
      },
      {
        id: 'phy1201-optics',
        title: 'Wave Optics: Interference, Diffraction & Polarization',
        shortDesc: 'Young double-slit fringes, thin films, single-slit minima & Brewster angle',
        keyPoints: [
          'Coherent sources & path difference Δx = mλ vs (m+1/2)λ',
          'Fringe width β = λD / d',
          'Single-slit diffraction dark fringes: a sinθ = mλ',
          'Brewster Law: tan(θ_B) = n2 / n1',
        ],
        content: `Course: PHY 1201 — Electromagnetism, Optics & Modern Physics (1st Year 2nd Semester)
Topic: Wave Optics (Interference, Diffraction & Polarization)

1. Interference (Young's Double Slit):
- Requires coherent sources (constant phase difference and identical frequency).
- Constructive interference (bright): path difference = mλ. Destructive (dark): (m + 1/2)λ.
- Fringe spacing β = λD / d increases with wavelength λ and screen distance D, and decreases with slit separation d.

2. Diffraction & Polarization:
- Single-slit diffraction produces a wide bright central maximum (twice the width of secondary maxima) with minima at a sinθ = mλ (m >= 1).
- Polarization proves light is a transverse wave. By Malus's Law, I = I0 cos^2(θ). At Brewster's angle tan(θ_B) = n, reflected light is completely polarized.`,
      },
      {
        id: 'phy1201-modern',
        title: 'Photoelectric Effect, Compton Shift & De Broglie Waves',
        shortDesc: 'Photon energy, work function, stopping potential & wave-particle duality',
        keyPoints: [
          'Einstein photoelectric equation: K_max = hf - φ',
          'Threshold frequency f0 & intensity vs frequency effect',
          'Compton wavelength shift Δλ = (h/mc)(1 - cosθ)',
          'De Broglie wavelength λ = h / p',
        ],
        content: `Course: PHY 1201 — Electromagnetism, Optics & Modern Physics (1st Year 2nd Semester)
Topic: Modern Physics Foundations

1. Photoelectric Effect:
- Classical wave theory failed because emission is instantaneous and max kinetic energy K_max = hf - φ = eV_s depends ONLY on light frequency f (above threshold f0 = φ/h), NOT on intensity.
- Increasing intensity increases the number of emitted photoelectrons (photocurrent) if f > f0.

2. Compton Scattering & De Broglie Matter Waves:
- Compton scattering confirmed photons carry momentum p = h/λ, shifting scattered X-ray wavelength by Δλ = (h / m_e c)(1 - cosθ).
- De Broglie hypothesis assigns wavelength λ = h / (mv) to moving matter particles; verified by electron diffraction.`,
      },
    ],
  },
  {
    id: 'eee-1201',
    code: 'EEE 1201',
    title: 'Electrical Circuits & Basic Electronics',
    credits: '3.0 Credits',
    summary: 'Nodal/mesh analysis, Thevenin/Norton, AC resonance, diodes, rectifiers & BJT/Op-Amp.',
    topics: [
      {
        id: 'eee1201-dc',
        title: 'KVL/KCL, Nodal/Mesh Analysis & Thevenin/Norton',
        shortDesc: 'Circuit reduction, dependent sources & Maximum Power Transfer condition',
        keyPoints: [
          'KCL (conservation of charge) & KVL (conservation of energy)',
          'Supernode & Supermesh rules',
          'Thevenin Vth & Rth calculation steps',
          'Max Power Transfer: RL = Rth (50% efficiency)',
        ],
        content: `Course: EEE 1201 — Electrical Circuits & Basic Electronics (1st Year 2nd Semester)
Topic: DC Circuit Analysis & Network Theorems

1. KCL & Nodal vs KVL & Mesh:
- KCL: Algebraic sum of currents at a node is zero; Nodal analysis uses node voltages as variables (forms a supernode when a voltage source sits between two non-reference nodes).
- KVL: Algebraic sum of voltages around any closed loop is zero; Mesh analysis applies only to planar circuits (forms a supermesh when a current source sits between two meshes).

2. Thevenin's & Norton's Theorems:
- Any linear two-terminal network simplifies to Vth in series with Rth (or IN = Vth/Rth in parallel with RN = Rth).
- To find Rth (independent sources only): short-circuit voltage sources and open-circuit current sources.
- Maximum Power Transfer occurs when load resistance RL = Rth, delivering P_max = Vth^2 / (4 Rth).`,
      },
      {
        id: 'eee1201-ac',
        title: 'AC Phasors, Impedance & RLC Resonance',
        shortDesc: 'XL/XC phase angles, real/reactive/apparent power, power factor & resonant frequency',
        keyPoints: [
          'Inductor V leads I by 90°; Capacitor I leads V by 90°',
          'Impedance Z = R + j(XL - XC)',
          'Series RLC resonance: ω0 = 1/√(LC), XL = XC',
          'Power Factor cos(θ) & real power P = Vrms Irms cos(θ)',
        ],
        content: `Course: EEE 1201 — Electrical Circuits & Basic Electronics (1st Year 2nd Semester)
Topic: AC Circuits, Phasors & Resonance

1. Impedance & Phase:
- Resistor: voltage and current in phase (Z = R).
- Inductor: Z_L = jωL (voltage leads current by 90°).
- Capacitor: Z_C = 1/(jωC) = -j/(ωC) (current leads voltage by 90°).

2. Power & Resonance:
- Real Power P = V_rms I_rms cos(θ) [Watts]; Reactive Power Q = V_rms I_rms sin(θ) [VAR]; Apparent Power S = V_rms I_rms [VA].
- At Series RLC Resonance (f0 = 1 / (2π√(LC))): XL equals XC, net reactance cancels, impedance is minimum (Z = R), current is maximum, and power factor equals 1.`,
      },
      {
        id: 'eee1201-diodes',
        title: 'PN Junction Diodes, Rectifiers & Zener Regulators',
        shortDesc: 'Forward/reverse bias, 0.7V barrier, half/bridge rectifiers & Zener breakdown',
        keyPoints: [
          'Silicon threshold ~0.7V; Germanium ~0.3V',
          'Half-wave vs Center-tap vs Bridge Rectifier PIV',
          'Ripple reduction with shunt capacitor',
          'Zener diode voltage regulation in reverse bias',
        ],
        content: `Course: EEE 1201 — Electrical Circuits & Basic Electronics (1st Year 2nd Semester)
Topic: PN Junction Diodes, Rectifiers & Zener Voltage Regulators

1. PN Junction Behavior:
- Forward bias (p to +, n to -) narrows depletion region and conducts sharply once barrier (~0.7V for Si) is exceeded.
- Reverse bias widens depletion region; tiny reverse saturation current flows until breakdown voltage.

2. Rectifiers & Zener Regulators:
- Bridge Rectifier uses 4 diodes, achieves full-wave rectification with Peak Inverse Voltage PIV = Vm (half of center-tap's 2Vm) and double the ripple frequency (2f_in).
- A Zener diode operates intentionally in reverse breakdown to clamp output voltage steady despite load or input voltage changes.`,
      },
      {
        id: 'eee1201-bjt-opamp',
        title: 'BJT Transistors & Op-Amp Circuits',
        shortDesc: 'Active/cutoff/saturation regions, β vs α, ideal Op-Amp virtual short & gain',
        keyPoints: [
          'IE = IB + IC and β = IC / IB',
          'Active mode (amplification) vs Saturation/Cutoff (switch)',
          'Ideal Op-Amp: infinite Rin, zero output R, virtual short (V+ = V-)',
          'Inverting gain -Rf/Rin vs Non-inverting 1 + Rf/R1',
        ],
        content: `Course: EEE 1201 — Electrical Circuits & Basic Electronics (1st Year 2nd Semester)
Topic: BJT Transistors & Operational Amplifiers

1. Bipolar Junction Transistor (BJT):
- Current relation: IE = IB + IC, with current gain β = IC / IB (typically 50–300) and α = IC / IE = β / (β + 1).
- Operating Regions: Cutoff (both junctions reverse-biased -> OFF switch), Saturation (both forward-biased -> ON switch), Active (BE forward, BC reverse -> linear amplifier).

2. Operational Amplifier (Op-Amp):
- Ideal rules with negative feedback: zero input current enters (+)/(-) pins, and differential voltage V+ ≈ V- (virtual short).
- Inverting Amplifier Gain: Av = -Rf / R_in.
- Non-Inverting Amplifier Gain: Av = 1 + (Rf / R1).`,
      },
    ],
  },
  {
    id: 'ged-1202',
    code: 'GED 1202',
    title: 'Technical Writing & Bangladesh Studies',
    credits: '2.0 Credits',
    summary: 'Academic writing, lab viva ethics, Liberation War 1971 & Constitutional framework.',
    topics: [
      {
        id: 'ged1202-writing',
        title: 'Technical Reports, Abstracts & Viva Communication',
        shortDesc: 'IMRaD structure, concise clarity, citations & defending ideas in oral viva',
        keyPoints: [
          'IMRaD format (Intro, Methods, Results, Discussion)',
          'Executive Summary vs Abstract difference',
          'Avoiding plagiarism with IEEE/APA citations',
          'Structured 3-step Viva response technique',
        ],
        content: `Course: GED 1202 — Technical Communication & Bangladesh Studies (1st Year 2nd Semester)
Topic: Technical Writing & Viva Communication

1. Engineering & Technical Reports:
- An Abstract concisely previews scope, method, and core results (~150–250 words), whereas an Executive Summary includes actionable conclusions and recommendations for decision-makers.
- Follow IMRaD: Introduction (why), Methodology (how), Results (what), Discussion (so what).
- Prefer active voice, concrete data, and precise visual captions; cite external sources consistently to maintain academic integrity.

2. Oral Viva Defense Strategy:
- Answer in 3 crisp beats: (1) Direct definition/answer first, (2) "Why/How" mechanism in 1–2 sentences, (3) Concrete example or edge case.
- If unsure of an exact number, state the governing principle honestly instead of guessing.`,
      },
      {
        id: 'ged1202-history',
        title: 'Language Movement 1952 to Liberation War 1971',
        shortDesc: '1952 Ekushey, 1954 United Front, 1966 Six-Point, 1969 Uprising & 1971 Victory',
        keyPoints: [
          '1952 Language Movement & UNESCO Feb 21 recognition',
          '1966 Six-Point Program (Charter of Freedom)',
          '1969 Mass Uprising & 1970 General Election',
          '7th March Speech, Mujibnagar Govt & Dec 16 Victory',
        ],
        content: `Course: GED 1202 — Technical Communication & Bangladesh Studies (1st Year 2nd Semester)
Topic: Historical Milestones of Bangladesh (1952–1971)

1. Road to Self-Determination:
- Feb 21, 1952: Student-led Language Movement established Bangla's rightful status; later recognized globally by UNESCO (1999) as International Mother Language Day.
- 1966 Six-Point Movement: Articulated economic, fiscal, and political autonomy for East Pakistan.
- 1969 Mass Uprising forced withdrawal of Agartala Conspiracy Case; followed by decisive Awami League victory in the December 1970 elections.

2. 1971 Liberation War:
- Historic 7th March 1971 address mobilized the nation for independence.
- Following March 25 Operation Searchlight, Independence was declared on March 26, and the Mujibnagar Government took oath on April 17, 1971.
- Across 11 sectors, the Mukti Bahini and allied forces achieved victory on December 16, 1971.`,
      },
      {
        id: 'ged1202-constitution',
        title: 'Constitution of Bangladesh & Governance',
        shortDesc: '1972 Constitution adoption, fundamental principles, rights & 3 organs of state',
        keyPoints: [
          'Adopted Nov 4, 1972; Effective Dec 16, 1972',
          'Four Fundamental State Principles & Fundamental Rights',
          'Legislature, Executive & Judiciary separation',
          'Sustainable Digital Governance & SDG goals',
        ],
        content: `Course: GED 1202 — Technical Communication & Bangladesh Studies (1st Year 2nd Semester)
Topic: Constitution & State Structure of Bangladesh

1. The 1972 Constitution:
- Adopted by the Constituent Assembly on November 4, 1972 and came into force on December 16, 1972.
- Guarantees Fundamental Rights (Articles 26–47) enforceable by the High Court Division via writ jurisdiction (Article 102).

2. Organs of the Republic:
- Legislature: Unicameral Jatiya Sangsad (Parliament) enacting laws and passing budgets.
- Executive: Cabinet headed by the Prime Minister, accountable to Parliament under parliamentary democracy.
- Judiciary: Independent Supreme Court (Appellate and High Court Divisions) acting as guardian of the Constitution.`,
      },
    ],
  },
];
