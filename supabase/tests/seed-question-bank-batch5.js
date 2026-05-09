const { createClient } = require('@supabase/supabase-js');

const supabaseUrl = 'https://qddgfxilizyqlybxrlsy.supabase.co';
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkZGdmeGlsaXp5cWx5YnhybHN5Iiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NzYzNTEzMiwiZXhwIjoyMDkzMjExMTMyfQ.RSiH8MhJ0iA9txvxKHwDIPWTqtulElMQnHnCSY46Y_A';
const hirerId = '4e674385-8b85-4fbf-a02d-2850a1c16fff';

const supabase = createClient(supabaseUrl, supabaseKey);

const questions = [
  // ===== Data Structures & Algorithms (10) =====
  {
    hirer_id: hirerId,
    question_text: 'What is the average-case time complexity of inserting an element into a hash table with a good hash function?',
    option_a: 'O(n)',
    option_b: 'O(log n)',
    option_c: 'O(1)',
    option_d: 'O(n log n)',
    correct_answer: 'C',
    tag: 'Data Structures'
  },
  {
    hirer_id: hirerId,
    question_text: 'In a balanced binary search tree with n nodes, what is the worst-case time complexity for searching an element?',
    option_a: 'O(n)',
    option_b: 'O(log n)',
    option_c: 'O(1)',
    option_d: 'O(n log n)',
    correct_answer: 'B',
    tag: 'Data Structures'
  },
  {
    hirer_id: hirerId,
    question_text: 'Which algorithm is most appropriate for finding the shortest path in a weighted graph with negative edge weights but no negative cycles?',
    option_a: 'Dijkstra\'s algorithm',
    option_b: 'Bellman-Ford algorithm',
    option_c: 'Breadth-first search',
    option_d: 'Prim\'s algorithm',
    correct_answer: 'B',
    tag: 'Data Structures'
  },
  {
    hirer_id: hirerId,
    question_text: 'What is the space complexity of merge sort when sorting an array of n elements?',
    option_a: 'O(1)',
    option_b: 'O(log n)',
    option_c: 'O(n)',
    option_d: 'O(n log n)',
    correct_answer: 'C',
    tag: 'Data Structures'
  },
  {
    hirer_id: hirerId,
    question_text: 'Which property must a problem exhibit for dynamic programming to be applicable?',
    option_a: 'Greedy choice property and optimal substructure',
    option_b: 'Overlapping subproblems and optimal substructure',
    option_c: 'Divide and conquer with no overlapping subproblems',
    option_d: 'Linear recurrence and constant space',
    correct_answer: 'B',
    tag: 'Data Structures'
  },
  {
    hirer_id: hirerId,
    question_text: 'What advantage does a doubly linked list have over a singly linked list when deleting a node given only a pointer to that node?',
    option_a: 'It uses less memory per node',
    option_b: 'It can traverse to the previous node in O(1) to update its next pointer',
    option_c: 'It has better cache locality',
    option_d: 'It supports random access in O(1)',
    correct_answer: 'B',
    tag: 'Data Structures'
  },
  {
    hirer_id: hirerId,
    question_text: 'Which data structure is most efficient for implementing a priority queue with O(log n) insert and extract-min operations?',
    option_a: 'Sorted array',
    option_b: 'Unsorted linked list',
    option_c: 'Binary heap',
    option_d: 'Hash table',
    correct_answer: 'C',
    tag: 'Data Structures'
  },
  {
    hirer_id: hirerId,
    question_text: 'When performing binary search on a sorted array of n elements, how many comparisons are needed in the worst case?',
    option_a: 'n',
    option_b: 'log₂(n) + 1',
    option_c: 'n/2',
    option_d: '2^n',
    correct_answer: 'B',
    tag: 'Data Structures'
  },
  {
    hirer_id: hirerId,
    question_text: 'What is the maximum number of recursive calls on the call stack when computing fibonacci(n) using naive recursion?',
    option_a: 'O(n)',
    option_b: 'O(2^n)',
    option_c: 'O(n^2)',
    option_d: 'O(log n)',
    correct_answer: 'A',
    tag: 'Data Structures'
  },
  {
    hirer_id: hirerId,
    question_text: 'What is the amortized time complexity of appending an element to a dynamic array that doubles in size when full?',
    option_a: 'O(n)',
    option_b: 'O(log n)',
    option_c: 'O(1)',
    option_d: 'O(n²)',
    correct_answer: 'C',
    tag: 'Data Structures'
  },

  // ===== Networking/HTTP (10) =====
  {
    hirer_id: hirerId,
    question_text: 'Which transport layer protocol provides reliable, ordered delivery of data and uses a three-way handshake for connection establishment?',
    option_a: 'UDP',
    option_b: 'TCP',
    option_c: 'QUIC',
    option_d: 'SCTP',
    correct_answer: 'B',
    tag: 'Networking'
  },
  {
    hirer_id: hirerId,
    question_text: 'What is the primary transport protocol used by HTTP/3, replacing TCP used in HTTP/2?',
    option_a: 'SCTP',
    option_b: 'UDP with custom reliability',
    option_c: 'QUIC',
    option_d: 'DTLS',
    correct_answer: 'C',
    tag: 'Networking'
  },
  {
    hirer_id: hirerId,
    question_text: 'During a TLS 1.3 handshake, how many round trips are required before encrypted application data can be sent?',
    option_a: '0 (zero-RTT always)',
    option_b: '1 round trip',
    option_c: '2 round trips',
    option_d: '3 round trips',
    correct_answer: 'B',
    tag: 'Networking'
  },
  {
    hirer_id: hirerId,
    question_text: 'In DNS resolution, what type of record maps a domain name to an IPv6 address?',
    option_a: 'A record',
    option_b: 'CNAME record',
    option_c: 'AAAA record',
    option_d: 'MX record',
    correct_answer: 'C',
    tag: 'Networking'
  },
  {
    hirer_id: hirerId,
    question_text: 'What HTTP upgrade mechanism do WebSockets use to establish a persistent, full-duplex connection?',
    option_a: 'HTTP CONNECT method with a tunnel',
    option_b: 'HTTP GET with Upgrade: websocket header',
    option_c: 'HTTP POST with Connection: keep-alive',
    option_d: 'HTTP PUT with Transfer-Encoding: chunked',
    correct_answer: 'B',
    tag: 'Networking'
  },
  {
    hirer_id: hirerId,
    question_text: 'Which CORS header specifies which HTTP methods are permitted when making cross-origin requests?',
    option_a: 'Access-Control-Allow-Origin',
    option_b: 'Access-Control-Allow-Methods',
    option_c: 'Access-Control-Allow-Headers',
    option_d: 'Access-Control-Max-Age',
    correct_answer: 'B',
    tag: 'Networking'
  },
  {
    hirer_id: hirerId,
    question_text: 'What HTTP status code indicates that the server understood the request but refuses to authorize it, and re-authenticating will not help?',
    option_a: '401 Unauthorized',
    option_b: '403 Forbidden',
    option_c: '407 Proxy Authentication Required',
    option_d: '429 Too Many Requests',
    correct_answer: 'B',
    tag: 'Networking'
  },
  {
    hirer_id: hirerId,
    question_text: 'According to REST principles, which HTTP method should be idempotent and used to replace an entire resource at a known URI?',
    option_a: 'POST',
    option_b: 'PATCH',
    option_c: 'PUT',
    option_d: 'DELETE',
    correct_answer: 'C',
    tag: 'Networking'
  },
  {
    hirer_id: hirerId,
    question_text: 'What is the key security advantage of using HTTP-only cookies over storing tokens in localStorage?',
    option_a: 'Cookies are encrypted by default',
    option_b: 'HTTP-only cookies cannot be accessed by JavaScript, mitigating XSS token theft',
    option_c: 'Cookies have unlimited storage capacity',
    option_d: 'Cookies are never sent with cross-origin requests',
    correct_answer: 'B',
    tag: 'Networking'
  },
  {
    hirer_id: hirerId,
    question_text: 'How does a CDN primarily reduce latency for end users?',
    option_a: 'By compressing all content to smaller sizes',
    option_b: 'By serving cached content from edge servers geographically closer to the user',
    option_c: 'By upgrading all connections to HTTP/3',
    option_d: 'By pre-rendering all dynamic pages at build time',
    correct_answer: 'B',
    tag: 'Networking'
  },

  // ===== Security (10) =====
  {
    hirer_id: hirerId,
    question_text: 'Which type of XSS attack stores malicious script on the server (e.g., in a database) and executes it when other users view the affected page?',
    option_a: 'Reflected XSS',
    option_b: 'Stored (Persistent) XSS',
    option_c: 'DOM-based XSS',
    option_d: 'Self-XSS',
    correct_answer: 'B',
    tag: 'Security'
  },
  {
    hirer_id: hirerId,
    question_text: 'What is the most effective server-side defense against CSRF attacks for state-changing requests?',
    option_a: 'Input length validation',
    option_b: 'Synchronizer token pattern (anti-CSRF tokens)',
    option_c: 'Content-Type validation only',
    option_d: 'Rate limiting all POST requests',
    correct_answer: 'B',
    tag: 'Security'
  },
  {
    hirer_id: hirerId,
    question_text: 'Which technique is the primary defense against SQL injection attacks?',
    option_a: 'Escaping all user input with addslashes()',
    option_b: 'Using parameterized queries (prepared statements)',
    option_c: 'Limiting input field length to 50 characters',
    option_d: 'Encoding output as HTML entities',
    correct_answer: 'B',
    tag: 'Security'
  },
  {
    hirer_id: hirerId,
    question_text: 'In the OWASP Top 10 (2021), which category addresses issues like hardcoded credentials, default passwords, and overly verbose error messages?',
    option_a: 'A01: Broken Access Control',
    option_b: 'A05: Security Misconfiguration',
    option_c: 'A07: Identification and Authentication Failures',
    option_d: 'A09: Security Logging and Monitoring Failures',
    correct_answer: 'B',
    tag: 'Security'
  },
  {
    hirer_id: hirerId,
    question_text: 'What is the primary risk of using the "none" algorithm in a JWT header if the server does not explicitly reject it?',
    option_a: 'The token expires immediately',
    option_b: 'An attacker can forge tokens without knowing the secret key',
    option_c: 'The payload is transmitted in plaintext',
    option_d: 'The token size exceeds browser cookie limits',
    correct_answer: 'B',
    tag: 'Security'
  },
  {
    hirer_id: hirerId,
    question_text: 'In OAuth 2.0, what is the purpose of the authorization code grant flow compared to the implicit flow?',
    option_a: 'It eliminates the need for a client secret entirely',
    option_b: 'It exchanges a short-lived code for tokens server-side, keeping tokens out of the browser',
    option_c: 'It allows unlimited token refresh without user interaction',
    option_d: 'It bypasses the consent screen for trusted applications',
    correct_answer: 'B',
    tag: 'Security'
  },
  {
    hirer_id: hirerId,
    question_text: 'What does HTTPS provide that HTTP does not, beyond encryption of data in transit?',
    option_a: 'Faster page load times due to compression',
    option_b: 'Server identity verification through certificate validation',
    option_c: 'Automatic input sanitization',
    option_d: 'Built-in DDoS protection',
    correct_answer: 'B',
    tag: 'Security'
  },
  {
    hirer_id: hirerId,
    question_text: 'What is the primary purpose of rate limiting on authentication endpoints?',
    option_a: 'To improve server response times for legitimate users',
    option_b: 'To mitigate brute-force and credential stuffing attacks',
    option_c: 'To reduce database storage requirements',
    option_d: 'To enforce password complexity rules',
    correct_answer: 'B',
    tag: 'Security'
  },
  {
    hirer_id: hirerId,
    question_text: 'Which input validation approach is generally considered more secure: allowlisting or denylisting?',
    option_a: 'Denylisting, because it blocks all known attack patterns',
    option_b: 'Allowlisting, because it only permits known-good input and rejects everything else',
    option_c: 'Both are equally secure when properly implemented',
    option_d: 'Neither; output encoding alone is sufficient',
    correct_answer: 'B',
    tag: 'Security'
  },
  {
    hirer_id: hirerId,
    question_text: 'Why is bcrypt preferred over SHA-256 for password hashing?',
    option_a: 'Bcrypt produces shorter hash outputs',
    option_b: 'Bcrypt is intentionally slow with a configurable work factor, making brute-force attacks costly',
    option_c: 'SHA-256 cannot handle passwords longer than 64 characters',
    option_d: 'Bcrypt encrypts passwords reversibly for account recovery',
    correct_answer: 'B',
    tag: 'Security'
  },

  // ===== HTML/CSS (10) =====
  {
    hirer_id: hirerId,
    question_text: 'Which HTML element is most semantically appropriate for the primary navigation links of a website?',
    option_a: '<div class="nav">',
    option_b: '<nav>',
    option_c: '<section id="navigation">',
    option_d: '<header>',
    correct_answer: 'B',
    tag: 'HTML/CSS'
  },
  {
    hirer_id: hirerId,
    question_text: 'What ARIA attribute should be used to associate an error message with a form input for screen reader users?',
    option_a: 'aria-label',
    option_b: 'aria-describedby',
    option_c: 'aria-hidden',
    option_d: 'aria-live',
    correct_answer: 'B',
    tag: 'HTML/CSS'
  },
  {
    hirer_id: hirerId,
    question_text: 'When should you choose CSS Grid over Flexbox for layout?',
    option_a: 'When you need to align items along a single axis only',
    option_b: 'When you need two-dimensional layout control over both rows and columns simultaneously',
    option_c: 'When you need to vertically center a single element',
    option_d: 'When you need to distribute space between inline elements',
    correct_answer: 'B',
    tag: 'HTML/CSS'
  },
  {
    hirer_id: hirerId,
    question_text: 'What is the specificity value of the CSS selector "#header .nav li.active a:hover"?',
    option_a: '0-1-2-3',
    option_b: '0-1-2-4',
    option_c: '0-1-3-3',
    option_d: '0-2-1-3',
    correct_answer: 'C',
    tag: 'HTML/CSS'
  },
  {
    hirer_id: hirerId,
    question_text: 'Which CSS unit is recommended for responsive font sizes that scale with the viewport while respecting user preferences?',
    option_a: 'px',
    option_b: 'clamp() with rem and vw units',
    option_c: 'vw only',
    option_d: 'em with fixed breakpoints',
    correct_answer: 'B',
    tag: 'HTML/CSS'
  },
  {
    hirer_id: hirerId,
    question_text: 'Which Core Web Vital metric measures the largest content element\'s render time and should be under 2.5 seconds?',
    option_a: 'First Contentful Paint (FCP)',
    option_b: 'Largest Contentful Paint (LCP)',
    option_c: 'Cumulative Layout Shift (CLS)',
    option_d: 'Interaction to Next Paint (INP)',
    correct_answer: 'B',
    tag: 'HTML/CSS'
  },
  {
    hirer_id: hirerId,
    question_text: 'What is the primary benefit of using Shadow DOM in web components?',
    option_a: 'It improves rendering performance by 10x',
    option_b: 'It provides style and DOM encapsulation, preventing external CSS from leaking in',
    option_c: 'It enables server-side rendering of components',
    option_d: 'It automatically lazy-loads component assets',
    correct_answer: 'B',
    tag: 'HTML/CSS'
  },
  {
    hirer_id: hirerId,
    question_text: 'How do CSS custom properties (variables) differ from preprocessor variables like those in Sass?',
    option_a: 'CSS variables are compiled away at build time',
    option_b: 'CSS variables are live in the browser, can be changed at runtime, and participate in the cascade',
    option_c: 'CSS variables cannot be scoped to specific selectors',
    option_d: 'CSS variables do not support fallback values',
    correct_answer: 'B',
    tag: 'HTML/CSS'
  },
  {
    hirer_id: hirerId,
    question_text: 'Which CSS property should be used to hint to the browser which properties will change, enabling GPU-accelerated animations?',
    option_a: 'transform: translateZ(0)',
    option_b: 'will-change',
    option_c: 'animation-fill-mode',
    option_d: 'backface-visibility: hidden',
    correct_answer: 'B',
    tag: 'HTML/CSS'
  },
  {
    hirer_id: hirerId,
    question_text: 'What is the correct way to associate a label with a form input for accessibility when they cannot be nested?',
    option_a: 'Using placeholder text as the label',
    option_b: 'Using the for attribute on <label> matching the input\'s id attribute',
    option_c: 'Adding a title attribute to the input',
    option_d: 'Placing the label in a <span> adjacent to the input',
    correct_answer: 'B',
    tag: 'HTML/CSS'
  }
];

async function seedQuestions() {
  console.log(`Inserting ${questions.length} questions into question_bank...`);

  const { data, error } = await supabase
    .from('question_bank')
    .insert(questions)
    .select();

  if (error) {
    console.error('Error inserting questions:', error.message);
    process.exit(1);
  }

  console.log(`Successfully inserted ${data.length} questions.`);

  // Summary by tag
  const tagCounts = {};
  data.forEach(q => {
    tagCounts[q.tag] = (tagCounts[q.tag] || 0) + 1;
  });
  console.log('Breakdown by tag:', tagCounts);
}

seedQuestions();
