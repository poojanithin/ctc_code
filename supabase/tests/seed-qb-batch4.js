const { createClient } = require('@supabase/supabase-js');

const SUPABASE_URL = 'https://qddgfxilizyqlybxrlsy.supabase.co';
const SUPABASE_SERVICE_ROLE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkZGdmeGlsaXp5cWx5YnhybHN5Iiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NzYzNTEzMiwiZXhwIjoyMDkzMjExMTMyfQ.RSiH8MhJ0iA9txvxKHwDIPWTqtulElMQnHnCSY46Y_A';
const HIRER_ID = '4e674385-8b85-4fbf-a02d-2850a1c16fff';

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

const questions = [
  // ===== JAVA QUESTIONS (10) =====
  {
    hirer_id: HIRER_ID,
    question_text: 'In the JVM, what is the difference between the Young Generation and Old Generation in the heap, and how does this affect garbage collection?',
    option_a: 'Young Generation stores static variables; Old Generation stores instance variables',
    option_b: 'Young Generation holds short-lived objects and uses minor GC (fast, stop-the-world); Old Generation holds long-lived objects promoted after surviving multiple minor GCs and uses major GC (slower, more expensive)',
    option_c: 'Young Generation is for primitive types; Old Generation is for reference types',
    option_d: 'Young Generation is thread-local; Old Generation is shared across threads',
    correct_answer: 'B',
    tag: 'Java',
  },
  {
    hirer_id: HIRER_ID,
    question_text: 'In Spring Boot, what is the difference between @Autowired constructor injection and field injection, and why is constructor injection preferred?',
    option_a: 'Field injection is faster at runtime; constructor injection is only for testing',
    option_b: 'Constructor injection makes dependencies explicit, enables immutability (final fields), and allows the class to be instantiated without a DI container for testing; field injection hides dependencies and prevents final fields',
    option_c: 'Constructor injection supports circular dependencies; field injection does not',
    option_d: 'They are functionally identical; constructor injection is just a style preference',
    correct_answer: 'B',
    tag: 'Java',
  },
