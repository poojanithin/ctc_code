-- Seed: 35 platform MCQ questions across 10 tags
-- All source='platform', status='active', hirer_id=NULL

INSERT INTO questions (text, option_a, option_b, option_c, option_d, correct_answer, tags, source, status, hirer_id) VALUES

-- Node.js (5 questions)
('What is the event loop in Node.js responsible for?',
 'Compiling TypeScript to JavaScript',
 'Managing asynchronous operations by offloading tasks and executing callbacks when ready',
 'Allocating memory for global variables',
 'Handling CSS rendering in server-side templates',
 'B', ARRAY['Node.js'], 'platform', 'active', NULL),

('Which Node.js module is used to create an HTTP server without any external packages?',
 'express',
 'http',
 'net',
 'server',
 'B', ARRAY['Node.js'], 'platform', 'active', NULL),

('What does process.nextTick() do in Node.js?',
 'Terminates the current process immediately',
 'Schedules a callback to run after the current operation completes but before any I/O events fire',
 'Pauses execution for one tick of the system clock',
 'Moves the process to the next available CPU core',
 'B', ARRAY['Node.js'], 'platform', 'active', NULL),

('Which statement about Node.js streams is correct?',
 'Streams can only be used for reading files',
 'All streams are instances of EventEmitter',
 'Streams block the event loop until data transfer completes',
 'Duplex streams can only read OR write, not both',
 'B', ARRAY['Node.js'], 'platform', 'active', NULL),

('What is the purpose of the cluster module in Node.js?',
 'To manage database connection pools',
 'To create child processes that share the same server port for load distribution',
 'To group related npm packages together',
 'To enable hot module replacement during development',
 'B', ARRAY['Node.js'], 'platform', 'active', NULL),

-- TypeScript (3 questions)
('What is the difference between "interface" and "type" in TypeScript?',
 'Interfaces can be extended and merged; type aliases cannot be merged but can represent unions and intersections',
 'They are completely identical with no differences',
 'Types can only represent primitive values',
 'Interfaces cannot have optional properties',
 'A', ARRAY['TypeScript'], 'platform', 'active', NULL),

('What does the "unknown" type represent in TypeScript?',
 'A type that accepts any value but requires type checking before use',
 'A type identical to "any" with no restrictions',
 'A type that represents undefined variables only',
 'A type used exclusively for error handling',
 'A', ARRAY['TypeScript'], 'platform', 'active', NULL),

('Which TypeScript utility type makes all properties of a type optional?',
 'Required<T>',
 'Partial<T>',
 'Readonly<T>',
 'Pick<T, K>',
 'B', ARRAY['TypeScript'], 'platform', 'active', NULL),

-- PostgreSQL (3 questions)
('What is the difference between a LEFT JOIN and an INNER JOIN in PostgreSQL?',
 'LEFT JOIN returns all rows from the left table plus matched rows from the right; INNER JOIN returns only matched rows from both',
 'INNER JOIN is faster because it uses indexes automatically',
 'LEFT JOIN can only be used with two tables',
 'There is no functional difference between them',
 'A', ARRAY['PostgreSQL'], 'platform', 'active', NULL),

('What does the EXPLAIN ANALYZE command do in PostgreSQL?',
 'Creates an optimized copy of the query',
 'Executes the query and shows the actual execution plan with timing information',
 'Analyzes table statistics without running the query',
 'Exports query results to a log file for analysis',
 'B', ARRAY['PostgreSQL'], 'platform', 'active', NULL),

('Which PostgreSQL feature allows you to define row-level access control policies?',
 'CHECK constraints',
 'Row Level Security (RLS)',
 'GRANT/REVOKE permissions',
 'Foreign key constraints',
 'B', ARRAY['PostgreSQL'], 'platform', 'active', NULL),

-- System Design (3 questions)
('What is the CAP theorem in distributed systems?',
 'A system can simultaneously provide Consistency, Availability, and Partition tolerance',
 'A distributed system can guarantee at most two of: Consistency, Availability, and Partition tolerance',
 'CAP stands for Cache, API, and Protocol layers',
 'It defines the maximum number of concurrent connections a system can handle',
 'B', ARRAY['System Design'], 'platform', 'active', NULL),

('When would you choose an event-driven architecture over a request-response pattern?',
 'When you need synchronous responses with guaranteed ordering',
 'When you need loose coupling between services and can tolerate eventual consistency',
 'When your system has only one service',
 'When you need to minimize the number of network calls',
 'B', ARRAY['System Design'], 'platform', 'active', NULL),

('What is the primary benefit of database sharding?',
 'It eliminates the need for database indexes',
 'It distributes data across multiple machines to handle larger datasets and higher throughput',
 'It automatically backs up data to multiple locations',
 'It converts SQL databases into NoSQL databases',
 'B', ARRAY['System Design'], 'platform', 'active', NULL),

-- React (3 questions)
('What is the purpose of the useCallback hook in React?',
 'To cache the result of an expensive computation',
 'To memoize a function reference so it does not change between renders unless dependencies change',
 'To create a callback that runs after the component unmounts',
 'To handle errors in async operations',
 'B', ARRAY['React'], 'platform', 'active', NULL),

('How does React reconciliation work?',
 'It re-renders the entire DOM on every state change',
 'It compares the new virtual DOM tree with the previous one and applies minimal updates to the real DOM',
 'It uses Web Workers to process DOM updates in parallel',
 'It batches all updates and applies them only when the browser is idle',
 'B', ARRAY['React'], 'platform', 'active', NULL),

('What problem does the React Context API solve?',
 'It replaces Redux for all state management needs',
 'It provides a way to pass data through the component tree without prop drilling',
 'It enables server-side rendering for all components',
 'It automatically optimizes re-renders for deeply nested components',
 'B', ARRAY['React'], 'platform', 'active', NULL),

-- Python (3 questions)
('What is the Global Interpreter Lock (GIL) in CPython?',
 'A security feature that prevents unauthorized code execution',
 'A mutex that allows only one thread to execute Python bytecode at a time',
 'A lock that prevents multiple processes from accessing the same file',
 'A mechanism to ensure global variables are thread-safe',
 'B', ARRAY['Python'], 'platform', 'active', NULL),

('What is the difference between a list and a tuple in Python?',
 'Lists are ordered and tuples are unordered',
 'Lists are mutable and tuples are immutable',
 'Tuples can only contain strings',
 'Lists use square brackets and cannot be nested',
 'B', ARRAY['Python'], 'platform', 'active', NULL),

('What does the @property decorator do in Python?',
 'It makes a class attribute private',
 'It allows a method to be accessed like an attribute, enabling getter/setter patterns',
 'It prevents a variable from being garbage collected',
 'It marks a method as static',
 'B', ARRAY['Python'], 'platform', 'active', NULL),

-- Leadership (3 questions)
('A team member consistently delivers late but produces high-quality work. What is the most effective first step?',
 'Set stricter deadlines with penalties for missing them',
 'Have a one-on-one to understand their workload and identify blockers, then collaboratively adjust expectations',
 'Reassign their tasks to faster team members',
 'Document the pattern and escalate to HR',
 'B', ARRAY['Leadership'], 'platform', 'active', NULL),

('What is the most important factor when scaling a team from 5 to 15 people?',
 'Hiring as quickly as possible to fill all positions',
 'Establishing clear communication structures, processes, and shared context before scaling',
 'Keeping the same flat structure that worked at 5 people',
 'Promoting the most senior person to manage everyone',
 'B', ARRAY['Leadership'], 'platform', 'active', NULL),

('How should a technical leader handle disagreements about architecture decisions?',
 'Make the decision unilaterally since they have the most experience',
 'Facilitate a structured discussion with clear criteria, document trade-offs, and make a time-bound decision',
 'Avoid the conflict and let the team figure it out',
 'Always defer to the most vocal team member',
 'B', ARRAY['Leadership'], 'platform', 'active', NULL),

-- Product Management (3 questions)
('What is the primary purpose of a product discovery phase?',
 'To build a prototype as quickly as possible',
 'To reduce risk by validating that a solution is valuable, usable, feasible, and viable before committing to build',
 'To create detailed technical specifications',
 'To finalize the project timeline and budget',
 'B', ARRAY['Product Management'], 'platform', 'active', NULL),

('How should a PM prioritize features when stakeholders have conflicting requests?',
 'Prioritize based on who has the highest title',
 'Use a framework that weighs impact, effort, and strategic alignment, then communicate trade-offs transparently',
 'Build everything requested in parallel',
 'Always prioritize revenue-generating features first regardless of context',
 'B', ARRAY['Product Management'], 'platform', 'active', NULL),

('What distinguishes an output metric from an outcome metric?',
 'Output metrics measure what you shipped; outcome metrics measure the change in user behavior or business results',
 'They are the same thing with different names',
 'Output metrics are qualitative and outcome metrics are quantitative',
 'Outcome metrics can only be measured annually',
 'A', ARRAY['Product Management'], 'platform', 'active', NULL),

-- AWS (3 questions)
('What is the difference between an Application Load Balancer and a Network Load Balancer?',
 'ALB operates at Layer 7 (HTTP/HTTPS) with content-based routing; NLB operates at Layer 4 (TCP/UDP) for ultra-low latency',
 'NLB is newer and always preferred over ALB',
 'ALB can only handle static content',
 'There is no meaningful difference for most applications',
 'A', ARRAY['AWS'], 'platform', 'active', NULL),

('When should you use DynamoDB over RDS in AWS?',
 'Always, because DynamoDB is newer and faster',
 'When you need single-digit millisecond latency at any scale with flexible schema and key-value or document access patterns',
 'When you need complex JOIN operations across multiple tables',
 'When your data model requires strict ACID transactions across multiple tables',
 'B', ARRAY['AWS'], 'platform', 'active', NULL),

('What is the purpose of AWS IAM roles compared to IAM users?',
 'Roles are for humans and users are for services',
 'Roles provide temporary credentials and can be assumed by services or users without long-term access keys',
 'Roles have more permissions than users by default',
 'Users are deprecated in favor of roles',
 'B', ARRAY['AWS'], 'platform', 'active', NULL),

-- Data Analysis (3 questions)
('What is the difference between correlation and causation?',
 'They mean the same thing in statistical analysis',
 'Correlation indicates two variables move together; causation means one variable directly influences the other',
 'Causation is weaker than correlation',
 'Correlation can only be positive, while causation can be negative',
 'B', ARRAY['Data Analysis'], 'platform', 'active', NULL),

('When is a median more appropriate than a mean for summarizing data?',
 'When the data is perfectly normally distributed',
 'When the data has significant outliers or is heavily skewed',
 'When you have fewer than 10 data points',
 'The mean is always preferred over the median',
 'B', ARRAY['Data Analysis'], 'platform', 'active', NULL),

('What does a p-value of 0.03 indicate in hypothesis testing?',
 'There is a 3% probability that the null hypothesis is true',
 'If the null hypothesis were true, there is a 3% chance of observing results at least as extreme as the data',
 'The effect size is 3%',
 'The test has 97% statistical power',
 'B', ARRAY['Data Analysis'], 'platform', 'active', NULL);
