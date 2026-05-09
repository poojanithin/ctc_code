const { createClient } = require('@supabase/supabase-js');

const supabaseUrl = 'https://qddgfxilizyqlybxrlsy.supabase.co';
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkZGdmeGlsaXp5cWx5YnhybHN5Iiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NzYzNTEzMiwiZXhwIjoyMDkzMjExMTMyfQ.RSiH8MhJ0iA9txvxKHwDIPWTqtulElMQnHnCSY46Y_A';
const hirerId = '4e674385-8b85-4fbf-a02d-2850a1c16fff';

const supabase = createClient(supabaseUrl, supabaseKey);

const questions = [
  // ===== JAVA (10 questions) =====
  {
    hirer_id: hirerId,
    question_text: 'Which JVM component is responsible for converting bytecode into native machine code at runtime?',
    option_a: 'Class Loader',
    option_b: 'Just-In-Time (JIT) Compiler',
    option_c: 'Garbage Collector',
    option_d: 'Bytecode Verifier',
    correct_answer: 'B',
    tag: 'Java'
  },
  {
    hirer_id: hirerId,
    question_text: 'Which garbage collection algorithm uses "stop-the-world" pauses for both young and old generation collections but achieves low latency by performing most work concurrently?',
    option_a: 'Serial GC',
    option_b: 'Parallel GC',
    option_c: 'G1 (Garbage-First) GC',
    option_d: 'Epsilon GC',
    correct_answer: 'C',
    tag: 'Java'
  },
  {
    hirer_id: hirerId,
    question_text: 'What happens when a thread calls wait() on an object without holding that object\'s intrinsic lock?',
    option_a: 'The thread is added to the wait set immediately',
    option_b: 'An IllegalMonitorStateException is thrown',
    option_c: 'The thread blocks until the lock becomes available',
    option_d: 'A deadlock occurs',
    correct_answer: 'B',
    tag: 'Java'
  },
  {
    hirer_id: hirerId,
    question_text: 'In Spring Boot, what is the default scope of a bean managed by the IoC container?',
    option_a: 'Prototype',
    option_b: 'Request',
    option_c: 'Singleton',
    option_d: 'Session',
    correct_answer: 'C',
    tag: 'Java'
  },
  {
    hirer_id: hirerId,
    question_text: 'Which terminal operation on a Java Stream triggers lazy evaluation and processes all intermediate operations?',
    option_a: 'filter()',
    option_b: 'map()',
    option_c: 'peek()',
    option_d: 'collect()',
    correct_answer: 'D',
    tag: 'Java'
  },
  {
    hirer_id: hirerId,
    question_text: 'What is type erasure in Java generics?',
    option_a: 'Generic type information is preserved at runtime for reflection',
    option_b: 'The compiler removes generic type parameters and replaces them with bounds or Object at compile time',
    option_c: 'Generic types are converted to primitive types for performance',
    option_d: 'Type parameters are stored in a separate metadata file',
    correct_answer: 'B',
    tag: 'Java'
  },
  {
    hirer_id: hirerId,
    question_text: 'In the Java Memory Model, what does the "happens-before" relationship guarantee?',
    option_a: 'One operation always executes before another in wall-clock time',
    option_b: 'Memory writes by one thread are guaranteed visible to another thread that observes the relationship',
    option_c: 'All threads see the same order of operations',
    option_d: 'Operations cannot be reordered by the compiler',
    correct_answer: 'B',
    tag: 'Java'
  },
  {
    hirer_id: hirerId,
    question_text: 'Which retention policy must a Java annotation have to be accessible via reflection at runtime?',
    option_a: 'RetentionPolicy.SOURCE',
    option_b: 'RetentionPolicy.CLASS',
    option_c: 'RetentionPolicy.RUNTIME',
    option_d: 'RetentionPolicy.COMPILE',
    correct_answer: 'C',
    tag: 'Java'
  },
  {
    hirer_id: hirerId,
    question_text: 'What distinguishes a functional interface from a regular interface in Java?',
    option_a: 'It must be annotated with @FunctionalInterface',
    option_b: 'It contains exactly one abstract method (SAM) and can have multiple default methods',
    option_c: 'It cannot extend other interfaces',
    option_d: 'It must only contain static methods',
    correct_answer: 'B',
    tag: 'Java'
  },
  {
    hirer_id: hirerId,
    question_text: 'What is the time complexity of ConcurrentHashMap\'s get() operation under normal conditions (no hash collisions)?',
    option_a: 'O(log n)',
    option_b: 'O(n)',
    option_c: 'O(1)',
    option_d: 'O(n log n)',
    correct_answer: 'C',
    tag: 'Java'
  },

  // ===== GO (10 questions) =====
  {
    hirer_id: hirerId,
    question_text: 'What is the default size of a goroutine\'s stack when it is first created?',
    option_a: '1 MB',
    option_b: '8 KB',
    option_c: '2 KB (since Go 1.4)',
    option_d: '64 KB',
    correct_answer: 'C',
    tag: 'Go'
  },
  {
    hirer_id: hirerId,
    question_text: 'What happens when you send a value on an unbuffered channel and no goroutine is ready to receive?',
    option_a: 'The value is discarded',
    option_b: 'The sending goroutine blocks until a receiver is ready',
    option_c: 'A runtime panic occurs',
    option_d: 'The value is buffered internally',
    correct_answer: 'B',
    tag: 'Go'
  },
  {
    hirer_id: hirerId,
    question_text: 'How does Go determine if a type satisfies an interface?',
    option_a: 'The type must explicitly declare that it implements the interface',
    option_b: 'The type must embed the interface',
    option_c: 'The type implicitly satisfies the interface if it implements all required methods',
    option_d: 'The type must be registered with the interface at package init',
    correct_answer: 'C',
    tag: 'Go'
  },
  {
    hirer_id: hirerId,
    question_text: 'In what order are deferred function calls executed when a function returns?',
    option_a: 'First-in, first-out (FIFO)',
    option_b: 'Last-in, first-out (LIFO / stack order)',
    option_c: 'In the order they appear in source code',
    option_d: 'Concurrently in separate goroutines',
    correct_answer: 'B',
    tag: 'Go'
  },
  {
    hirer_id: hirerId,
    question_text: 'What is the primary purpose of context.Context in Go?',
    option_a: 'To pass database connections between functions',
    option_b: 'To carry deadlines, cancellation signals, and request-scoped values across API boundaries',
    option_c: 'To manage goroutine scheduling priority',
    option_d: 'To handle HTTP request routing',
    correct_answer: 'B',
    tag: 'Go'
  },
  {
    hirer_id: hirerId,
    question_text: 'What is the key difference between a slice and an array in Go?',
    option_a: 'Arrays can grow dynamically; slices cannot',
    option_b: 'Slices are reference types backed by an underlying array with length and capacity; arrays are fixed-size value types',
    option_c: 'Arrays support generics; slices do not',
    option_d: 'Slices are stored on the heap; arrays are always on the stack',
    correct_answer: 'B',
    tag: 'Go'
  },
  {
    hirer_id: hirerId,
    question_text: 'Why does Go not have exceptions, and what pattern is used instead?',
    option_a: 'Go uses global error variables checked after each call',
    option_b: 'Go returns errors as values (typically the last return value) to make error handling explicit',
    option_c: 'Go uses panic/recover for all error handling',
    option_d: 'Go uses sentinel nil checks on all return types',
    correct_answer: 'B',
    tag: 'Go'
  },
  {
    hirer_id: hirerId,
    question_text: 'Which concurrency pattern uses a select statement with multiple channels to handle the first available result?',
    option_a: 'Pipeline pattern',
    option_b: 'Fan-out/fan-in pattern',
    option_c: 'Or-channel / first-response pattern',
    option_d: 'Worker pool pattern',
    correct_answer: 'C',
    tag: 'Go'
  },
  {
    hirer_id: hirerId,
    question_text: 'What file in a Go module defines the module path and its dependency requirements?',
    option_a: 'go.sum',
    option_b: 'go.mod',
    option_c: 'vendor.json',
    option_d: 'Gopkg.toml',
    correct_answer: 'B',
    tag: 'Go'
  },
  {
    hirer_id: hirerId,
    question_text: 'Which function from the testing package is used to run subtests in Go?',
    option_a: 't.Parallel()',
    option_b: 't.Run(name, func)',
    option_c: 't.Sub(name, func)',
    option_d: 'testing.Subtest(name, func)',
    correct_answer: 'B',
    tag: 'Go'
  },

  // ===== REDIS (10 questions) =====
  {
    hirer_id: hirerId,
    question_text: 'Which Redis data structure is most appropriate for implementing a leaderboard with ranked scores?',
    option_a: 'List',
    option_b: 'Hash',
    option_c: 'Sorted Set (ZSET)',
    option_d: 'Set',
    correct_answer: 'C',
    tag: 'Redis'
  },
  {
    hirer_id: hirerId,
    question_text: 'In Redis Pub/Sub, what happens to messages published when there are no subscribers on that channel?',
    option_a: 'Messages are queued until a subscriber connects',
    option_b: 'Messages are persisted to disk for later delivery',
    option_c: 'Messages are lost — Redis Pub/Sub has no message persistence',
    option_d: 'Messages are redirected to a dead-letter channel',
    correct_answer: 'C',
    tag: 'Redis'
  },
  {
    hirer_id: hirerId,
    question_text: 'What is the main trade-off between RDB and AOF persistence in Redis?',
    option_a: 'RDB provides point-in-time snapshots with potential data loss; AOF logs every write for better durability but larger files',
    option_b: 'RDB is slower to restore; AOF is faster to restore',
    option_c: 'RDB works only in cluster mode; AOF works in standalone mode',
    option_d: 'RDB compresses data; AOF does not support compression',
    correct_answer: 'A',
    tag: 'Redis'
  },
  {
    hirer_id: hirerId,
    question_text: 'How does Redis Cluster distribute keys across nodes?',
    option_a: 'Consistent hashing with virtual nodes',
    option_b: 'Hash slots — the keyspace is divided into 16384 slots assigned to nodes',
    option_c: 'Round-robin distribution',
    option_d: 'Range-based partitioning by key prefix',
    correct_answer: 'B',
    tag: 'Redis'
  },
  {
    hirer_id: hirerId,
    question_text: 'Which eviction policy removes the least recently used keys that have an expiration set?',
    option_a: 'allkeys-lru',
    option_b: 'volatile-lru',
    option_c: 'volatile-ttl',
    option_d: 'noeviction',
    correct_answer: 'B',
    tag: 'Redis'
  },
  {
    hirer_id: hirerId,
    question_text: 'Why are Redis transactions (MULTI/EXEC) not considered truly atomic in the traditional ACID sense?',
    option_a: 'They do not support rollback — if a command fails, other commands in the transaction still execute',
    option_b: 'They allow other clients to interleave commands',
    option_c: 'They do not guarantee durability',
    option_d: 'They cannot span multiple keys',
    correct_answer: 'A',
    tag: 'Redis'
  },
  {
    hirer_id: hirerId,
    question_text: 'What is the primary advantage of using Lua scripting in Redis?',
    option_a: 'Lua scripts run in a separate thread for parallelism',
    option_b: 'Scripts execute atomically on the server, reducing round trips and ensuring no interleaving',
    option_c: 'Lua provides access to the file system for logging',
    option_d: 'Scripts can modify Redis configuration at runtime',
    correct_answer: 'B',
    tag: 'Redis'
  },
  {
    hirer_id: hirerId,
    question_text: 'What does a Redis Stream consumer group provide that a simple XREAD does not?',
    option_a: 'Faster read performance',
    option_b: 'Message acknowledgment tracking and the ability to distribute messages among multiple consumers',
    option_c: 'Automatic message expiration',
    option_d: 'Built-in message encryption',
    correct_answer: 'B',
    tag: 'Redis'
  },
  {
    hirer_id: hirerId,
    question_text: 'What is the role of Redis Sentinel in a Redis deployment?',
    option_a: 'It handles data sharding across nodes',
    option_b: 'It provides automatic failover, monitoring, and service discovery for master-replica setups',
    option_c: 'It compresses data for storage optimization',
    option_d: 'It manages client connection pooling',
    correct_answer: 'B',
    tag: 'Redis'
  },
  {
    hirer_id: hirerId,
    question_text: 'Which caching pattern writes data to the cache only when it is first requested (cache miss)?',
    option_a: 'Write-through',
    option_b: 'Write-behind (write-back)',
    option_c: 'Cache-aside (lazy loading)',
    option_d: 'Read-through',
    correct_answer: 'C',
    tag: 'Redis'
  },

  // ===== GRAPHQL (10 questions) =====
  {
    hirer_id: hirerId,
    question_text: 'In a GraphQL schema, what does the exclamation mark (!) after a type indicate?',
    option_a: 'The field is deprecated',
    option_b: 'The field is non-nullable — the server guarantees it will never return null',
    option_c: 'The field is unique across all records',
    option_d: 'The field is indexed for performance',
    correct_answer: 'B',
    tag: 'GraphQL'
  },
  {
    hirer_id: hirerId,
    question_text: 'What is the purpose of a resolver function in GraphQL?',
    option_a: 'To validate the schema at compile time',
    option_b: 'To fetch or compute the data for a specific field in the schema',
    option_c: 'To handle authentication and authorization',
    option_d: 'To serialize the response into JSON format',
    correct_answer: 'B',
    tag: 'GraphQL'
  },
  {
    hirer_id: hirerId,
    question_text: 'How do GraphQL mutations differ from queries in terms of execution?',
    option_a: 'Mutations are always executed in parallel; queries are sequential',
    option_b: 'Root mutation fields are resolved sequentially to ensure side effects are predictable; query fields resolve in parallel',
    option_c: 'Mutations bypass the type system for flexibility',
    option_d: 'There is no execution difference; the distinction is purely semantic',
    correct_answer: 'B',
    tag: 'GraphQL'
  },
  {
    hirer_id: hirerId,
    question_text: 'Which transport protocol is most commonly used for GraphQL subscriptions?',
    option_a: 'HTTP long polling',
    option_b: 'WebSockets',
    option_c: 'Server-Sent Events (SSE) exclusively',
    option_d: 'gRPC streaming',
    correct_answer: 'B',
    tag: 'GraphQL'
  },
  {
    hirer_id: hirerId,
    question_text: 'What is the N+1 problem in GraphQL and how is it typically solved?',
    option_a: 'It refers to schema versioning; solved by deprecation directives',
    option_b: 'Resolvers fetch related data one-by-one for each parent item; solved by batching with DataLoader',
    option_c: 'It refers to pagination limits; solved by cursor-based pagination',
    option_d: 'It refers to circular type references; solved by lazy resolution',
    correct_answer: 'B',
    tag: 'GraphQL'
  },
  {
    hirer_id: hirerId,
    question_text: 'What is the purpose of fragments in GraphQL?',
    option_a: 'To define reusable sets of fields that can be included in multiple queries to avoid repetition',
    option_b: 'To split a large schema into multiple files',
    option_c: 'To create partial responses for streaming',
    option_d: 'To define default values for query variables',
    correct_answer: 'A',
    tag: 'GraphQL'
  },
  {
    hirer_id: hirerId,
    question_text: 'What does the @deprecated directive do in a GraphQL schema?',
    option_a: 'It removes the field from the schema entirely',
    option_b: 'It marks a field or enum value as deprecated with an optional reason, signaling clients to migrate',
    option_c: 'It prevents the field from being queried',
    option_d: 'It triggers a warning error in the response',
    correct_answer: 'B',
    tag: 'GraphQL'
  },
  {
    hirer_id: hirerId,
    question_text: 'In the Relay-style cursor-based pagination, what do "edges" and "pageInfo" represent?',
    option_a: 'Edges are error boundaries; pageInfo contains schema metadata',
    option_b: 'Edges wrap each node with a cursor; pageInfo provides hasNextPage, hasPreviousPage, and cursor positions',
    option_c: 'Edges define relationships between types; pageInfo is the total count',
    option_d: 'Edges are deprecated; pageInfo replaces them entirely',
    correct_answer: 'B',
    tag: 'GraphQL'
  },
  {
    hirer_id: hirerId,
    question_text: 'How should errors be represented in a GraphQL response according to the specification?',
    option_a: 'Using HTTP status codes exclusively (4xx, 5xx)',
    option_b: 'In a top-level "errors" array alongside "data", with each error containing message, locations, and path',
    option_c: 'By returning null for the entire response',
    option_d: 'Using a custom "error" field in the schema',
    correct_answer: 'B',
    tag: 'GraphQL'
  },
  {
    hirer_id: hirerId,
    question_text: 'What is a key advantage of GraphQL over REST for client applications?',
    option_a: 'GraphQL is always faster because it uses binary serialization',
    option_b: 'Clients can request exactly the fields they need, avoiding over-fetching and under-fetching',
    option_c: 'GraphQL automatically handles caching better than REST',
    option_d: 'GraphQL does not require a network connection',
    correct_answer: 'B',
    tag: 'GraphQL'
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
  console.log('Breakdown by tag:');
  const tags = {};
  data.forEach(q => {
    tags[q.tag] = (tags[q.tag] || 0) + 1;
  });
  Object.entries(tags).forEach(([tag, count]) => {
    console.log(`  ${tag}: ${count}`);
  });
}

seedQuestions();
