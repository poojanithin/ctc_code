/**
 * Question Bank Seed — Platform MCQ Questions
 * 
 * Inserts curated technical MCQ questions into the question_bank table.
 * These are platform-level questions (hirer_id = NULL, source = 'platform').
 * Available to all hirers via the QuestionPicker.
 *
 * Run: node supabase/tests/seed-question-bank.js
 */
const { createClient } = require('@supabase/supabase-js');

const svc = createClient(
  'https://qddgfxilizyqlybxrlsy.supabase.co',
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkZGdmeGlsaXp5cWx5YnhybHN5Iiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NzYzNTEzMiwiZXhwIjoyMDkzMjExMTMyfQ.RSiH8MhJ0iA9txvxKHwDIPWTqtulElMQnHnCSY46Y_A'
);

const questions = [
  // === JAVASCRIPT (20 questions) ===
  { tag: 'JavaScript', question_text: 'What is the output of: typeof typeof 1?', option_a: '"number"', option_b: '"string"', option_c: '"object"', option_d: '"undefined"', correct_answer: 'B' },
  { tag: 'JavaScript', question_text: 'Which method returns a new array without modifying the original?', option_a: 'splice()', option_b: 'push()', option_c: 'map()', option_d: 'sort()', correct_answer: 'C' },
  { tag: 'JavaScript', question_text: 'What does "use strict" do in JavaScript?', option_a: 'Enables ES6 features', option_b: 'Prevents silent errors and unsafe actions', option_c: 'Makes code run faster', option_d: 'Enables TypeScript mode', correct_answer: 'B' },
  { tag: 'JavaScript', question_text: 'What is the output of: [] == false?', option_a: 'true', option_b: 'false', option_c: 'TypeError', option_d: 'undefined', correct_answer: 'A' },
  { tag: 'JavaScript', question_text: 'Which statement about closures is correct?', option_a: 'They only work with var declarations', option_b: 'A closure gives access to an outer function scope from an inner function', option_c: 'Closures are only created inside classes', option_d: 'They prevent garbage collection entirely', correct_answer: 'B' },
  { tag: 'JavaScript', question_text: 'What is the output of: console.log(0.1 + 0.2 === 0.3)?', option_a: 'true', option_b: 'false', option_c: 'NaN', option_d: 'TypeError', correct_answer: 'B' },
  { tag: 'JavaScript', question_text: 'What does Promise.all() return if one promise rejects?', option_a: 'An array with null for the rejected promise', option_b: 'It rejects with the first rejection reason', option_c: 'It waits for all promises to settle', option_d: 'It returns undefined', correct_answer: 'B' },
  { tag: 'JavaScript', question_text: 'What is event delegation?', option_a: 'Assigning events to every child element', option_b: 'Using a single event listener on a parent to handle events on children', option_c: 'Delegating events to web workers', option_d: 'Removing event listeners after use', correct_answer: 'B' },
  { tag: 'JavaScript', question_text: 'What is the temporal dead zone?', option_a: 'Time between page load and DOMContentLoaded', option_b: 'Period between entering scope and variable declaration for let/const', option_c: 'The time a setTimeout callback waits', option_d: 'Memory allocated but not yet used', correct_answer: 'B' },
  { tag: 'JavaScript', question_text: 'Which is NOT a primitive type in JavaScript?', option_a: 'symbol', option_b: 'bigint', option_c: 'array', option_d: 'undefined', correct_answer: 'C' },
  { tag: 'JavaScript', question_text: 'What does Object.freeze() do?', option_a: 'Prevents adding new properties only', option_b: 'Makes the object completely immutable (shallow)', option_c: 'Deletes all properties', option_d: 'Converts object to a string', correct_answer: 'B' },
  { tag: 'JavaScript', question_text: 'What is the output of: typeof null?', option_a: '"null"', option_b: '"undefined"', option_c: '"object"', option_d: '"boolean"', correct_answer: 'C' },
  { tag: 'JavaScript', question_text: 'Which array method executes a function for each element and returns undefined?', option_a: 'map()', option_b: 'filter()', option_c: 'forEach()', option_d: 'reduce()', correct_answer: 'C' },
  { tag: 'JavaScript', question_text: 'What is the difference between == and ===?', option_a: '== checks type, === checks value', option_b: '== performs type coercion, === does not', option_c: 'They are identical', option_d: '=== is deprecated', correct_answer: 'B' },
  { tag: 'JavaScript', question_text: 'What does the spread operator (...) do?', option_a: 'Only works with arrays', option_b: 'Expands an iterable into individual elements', option_c: 'Creates a deep copy', option_d: 'Merges two functions', correct_answer: 'B' },
  { tag: 'JavaScript', question_text: 'What is the output of: [..."hello"]?', option_a: '["hello"]', option_b: '["h","e","l","l","o"]', option_c: '[["hello"]]', option_d: 'SyntaxError', correct_answer: 'B' },
  { tag: 'JavaScript', question_text: 'Which statement about async/await is true?', option_a: 'await can be used outside async functions', option_b: 'async functions always return a Promise', option_c: 'await blocks the entire thread', option_d: 'async/await replaces Promises entirely', correct_answer: 'B' },
  { tag: 'JavaScript', question_text: 'What is the purpose of WeakMap?', option_a: 'A map that only accepts string keys', option_b: 'A map with weakly held keys that can be garbage collected', option_c: 'A faster version of Map', option_d: 'A map that expires after time', correct_answer: 'B' },
  { tag: 'JavaScript', question_text: 'What does Array.from() do?', option_a: 'Converts an array to a string', option_b: 'Creates a new array from an array-like or iterable object', option_c: 'Removes elements from an array', option_d: 'Checks if a value is an array', correct_answer: 'B' },
  { tag: 'JavaScript', question_text: 'What is the output of: console.log(1 + "2" + 3)?', option_a: '6', option_b: '"123"', option_c: '"33"', option_d: 'NaN', correct_answer: 'B' },

  // === TYPESCRIPT (15 questions) ===
  { tag: 'TypeScript', question_text: 'What is the difference between "interface" and "type" in TypeScript?', option_a: 'They are completely identical', option_b: 'Interfaces can be extended/merged, types use intersections', option_c: 'Types cannot define objects', option_d: 'Interfaces are deprecated', correct_answer: 'B' },
  { tag: 'TypeScript', question_text: 'What does the "unknown" type represent?', option_a: 'Same as "any"', option_b: 'A type-safe counterpart of "any" that requires type checking before use', option_c: 'An undefined variable', option_d: 'A type that can only be null', correct_answer: 'B' },
  { tag: 'TypeScript', question_text: 'What is a discriminated union?', option_a: 'A union type with a common literal property used for narrowing', option_b: 'A union that excludes certain types', option_c: 'A type that discriminates between classes', option_d: 'A deprecated TypeScript feature', correct_answer: 'A' },
  { tag: 'TypeScript', question_text: 'What does "keyof" do?', option_a: 'Returns the values of an object', option_b: 'Creates a union type of all property names of a type', option_c: 'Checks if a key exists', option_d: 'Deletes a key from a type', correct_answer: 'B' },
  { tag: 'TypeScript', question_text: 'What is the "never" type used for?', option_a: 'Variables that are always undefined', option_b: 'Functions that never return (throw or infinite loop)', option_c: 'Optional parameters', option_d: 'Nullable types', correct_answer: 'B' },
  { tag: 'TypeScript', question_text: 'What does "Partial<T>" do?', option_a: 'Makes all properties required', option_b: 'Makes all properties optional', option_c: 'Removes all properties', option_d: 'Makes properties readonly', correct_answer: 'B' },
  { tag: 'TypeScript', question_text: 'What is a generic constraint?', option_a: 'A way to limit what types a generic can accept using "extends"', option_b: 'A way to make generics optional', option_c: 'A runtime type check', option_d: 'A way to constrain array length', correct_answer: 'A' },
  { tag: 'TypeScript', question_text: 'What does "readonly" do to a property?', option_a: 'Makes it private', option_b: 'Prevents reassignment after initialization', option_c: 'Makes it optional', option_d: 'Hides it from intellisense', correct_answer: 'B' },
  { tag: 'TypeScript', question_text: 'What is type narrowing?', option_a: 'Converting a type to a smaller type', option_b: 'Refining a type to a more specific type within a code block', option_c: 'Removing properties from a type', option_d: 'Making a type nullable', correct_answer: 'B' },
  { tag: 'TypeScript', question_text: 'What does "Record<K, V>" create?', option_a: 'An array of key-value pairs', option_b: 'An object type with keys of type K and values of type V', option_c: 'A database record', option_d: 'A tuple type', correct_answer: 'B' },
  { tag: 'TypeScript', question_text: 'What is declaration merging?', option_a: 'Combining two files into one', option_b: 'Multiple declarations of the same interface are automatically merged', option_c: 'Merging types with unions', option_d: 'Combining namespaces with classes', correct_answer: 'B' },
  { tag: 'TypeScript', question_text: 'What does the "infer" keyword do in conditional types?', option_a: 'Infers the return type of a function', option_b: 'Declares a type variable within a conditional type', option_c: 'Automatically assigns types', option_d: 'Infers generic parameters at runtime', correct_answer: 'B' },
  { tag: 'TypeScript', question_text: 'What is the difference between "any" and "unknown"?', option_a: 'No difference', option_b: '"unknown" requires type assertion or narrowing before use', option_c: '"any" is safer than "unknown"', option_d: '"unknown" only works with objects', correct_answer: 'B' },
  { tag: 'TypeScript', question_text: 'What does "Omit<T, K>" do?', option_a: 'Adds properties to a type', option_b: 'Creates a type with all properties of T except those in K', option_c: 'Makes properties optional', option_d: 'Removes methods from a type', correct_answer: 'B' },
  { tag: 'TypeScript', question_text: 'What is a mapped type?', option_a: 'A type that maps to a database', option_b: 'A type created by transforming properties of another type', option_c: 'A type for Map objects only', option_d: 'A type alias for arrays', correct_answer: 'B' },

  // === REACT (15 questions) ===
  { tag: 'React', question_text: 'What is the purpose of useEffect cleanup function?', option_a: 'To clear the component state', option_b: 'To clean up subscriptions, timers, or listeners before unmount or re-run', option_c: 'To reset props', option_d: 'To force a re-render', correct_answer: 'B' },
  { tag: 'React', question_text: 'When does React re-render a component?', option_a: 'Only when props change', option_b: 'When state or props change, or parent re-renders', option_c: 'Only when forceUpdate is called', option_d: 'Every second automatically', correct_answer: 'B' },
  { tag: 'React', question_text: 'What is the purpose of React.memo()?', option_a: 'To memoize state values', option_b: 'To skip re-rendering if props have not changed', option_c: 'To cache API responses', option_d: 'To store component references', correct_answer: 'B' },
  { tag: 'React', question_text: 'What is the key prop used for in lists?', option_a: 'Styling purposes', option_b: 'Helping React identify which items changed, added, or removed', option_c: 'Sorting the list', option_d: 'Accessibility labels', correct_answer: 'B' },
  { tag: 'React', question_text: 'What is the difference between controlled and uncontrolled components?', option_a: 'Controlled components use refs, uncontrolled use state', option_b: 'Controlled components have form data handled by React state', option_c: 'There is no difference', option_d: 'Uncontrolled components cannot have default values', correct_answer: 'B' },
  { tag: 'React', question_text: 'What does useCallback do?', option_a: 'Calls a function immediately', option_b: 'Returns a memoized version of a callback that only changes if dependencies change', option_c: 'Creates a new function on every render', option_d: 'Replaces useEffect for callbacks', correct_answer: 'B' },
  { tag: 'React', question_text: 'What is the Context API used for?', option_a: 'Making API calls', option_b: 'Passing data through the component tree without prop drilling', option_c: 'Managing server state', option_d: 'Routing between pages', correct_answer: 'B' },
  { tag: 'React', question_text: 'What is a React Portal?', option_a: 'A way to navigate between pages', option_b: 'A way to render children into a DOM node outside the parent hierarchy', option_c: 'A state management tool', option_d: 'A testing utility', correct_answer: 'B' },
  { tag: 'React', question_text: 'What is the purpose of useMemo?', option_a: 'To memoize a component', option_b: 'To memoize an expensive computation and recompute only when dependencies change', option_c: 'To store form data', option_d: 'To replace useState', correct_answer: 'B' },
  { tag: 'React', question_text: 'What is the virtual DOM?', option_a: 'A copy of the real DOM stored in a database', option_b: 'A lightweight JS representation of the DOM that React uses for efficient updates', option_c: 'A browser API for faster rendering', option_d: 'The shadow DOM', correct_answer: 'B' },
  { tag: 'React', question_text: 'What happens if you call setState inside useEffect without dependencies?', option_a: 'Nothing happens', option_b: 'It causes an infinite re-render loop', option_c: 'It only runs once', option_d: 'It throws an error', correct_answer: 'B' },
  { tag: 'React', question_text: 'What is the purpose of useRef?', option_a: 'To create reactive state', option_b: 'To persist a mutable value across renders without causing re-renders', option_c: 'To reference other components', option_d: 'To replace useState', correct_answer: 'B' },
  { tag: 'React', question_text: 'What is Suspense used for?', option_a: 'Error handling', option_b: 'Showing fallback content while waiting for lazy-loaded components or data', option_c: 'Suspending state updates', option_d: 'Pausing animations', correct_answer: 'B' },
  { tag: 'React', question_text: 'What is the rules of hooks?', option_a: 'Hooks can be called anywhere', option_b: 'Hooks must be called at the top level and only in React functions', option_c: 'Hooks must be called inside loops', option_d: 'Hooks can only be used in class components', correct_answer: 'B' },
  { tag: 'React', question_text: 'What does useReducer provide over useState?', option_a: 'Better performance always', option_b: 'More predictable state transitions for complex state logic', option_c: 'Automatic persistence', option_d: 'Server-side state management', correct_answer: 'B' },
];

async function main() {
  console.log(`Seeding ${questions.length} questions into question_bank...`);

  // Insert in batches of 20
  for (let i = 0; i < questions.length; i += 20) {
    const batch = questions.slice(i, i + 20).map(q => ({
      ...q,
      hirer_id: '4e674385-8b85-4fbf-a02d-2850a1c16fff',
      
    }));
    const { error } = await svc.from('question_bank').insert(batch);
    if (error) {
      console.error(`Batch ${i/20 + 1} failed:`, error.message);
    } else {
      console.log(`  ✓ Batch ${i/20 + 1}: ${batch.length} questions (${batch[0].tag} - ${batch[batch.length-1].tag})`);
    }
  }

  console.log('\n✅ Question bank seed complete!');
  console.log(`   Total: ${questions.length} questions`);
  console.log('   Tags: JavaScript (20), TypeScript (15), React (15)');
  console.log('\n   Run again with more batches for: Node.js, Python, SQL, AWS, Docker, System Design');
  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
