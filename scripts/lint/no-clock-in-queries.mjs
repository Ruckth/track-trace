/**
 * Convex keeps the answer of a query and runs it again only when the data it read changes, never because time
 * passed. This finds clock and random reads written inside the handler of a query. Convex's own rule,
 * no-time-or-random-in-queries, knows `query` and `internalQuery` but none of our constructors.
 */
const READS = new Set(["Date.now", "Math.random", "crypto.randomUUID", "crypto.getRandomValues", "performance.now"]);
/** `query`, `queryOperation` and every constructor in convex/functions.ts, such as `staffQuery` or `publicIdentityQuery("viewer")`. */
const QUERY = /^(?:query|queryOperation|\w+Query)$/;
const FUNCTIONS = new Set(["ArrowFunctionExpression", "FunctionExpression", "FunctionDeclaration"]);

/** @type {import("eslint").Rule.RuleModule} */
export default {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      read: "A query must not read {{what}}: Convex does not run it again when time passes. Take a rounded time as an argument, "
        + "or return the timestamp and let the screen decide. When the server's time has to decide, keep the read and say why: "
        + "// eslint-disable-next-line local/no-clock-in-queries -- reason",
    },
  },
  create(context) {
    const { sourceCode } = context, handlers = new Set(), reads = [];
    /** What a name declared in this file stands for. */
    const resolve = node => {
      if (node?.type !== "Identifier") return node;
      for (let scope = sourceCode.getScope(node); scope; scope = scope.upper) {
        const found = scope.set.get(node.name)?.defs[0]?.node;
        if (found) return found.type === "VariableDeclarator" ? found.init : found;
      }
    };
    const isQuery = callee => callee.type === "CallExpression" ? isQuery(callee.callee) : callee.type === "Identifier" && QUERY.test(callee.name);
    const read = (node, what) => reads.push({ node, what });
    return {
      CallExpression(node) {
        // Called without `new`, Date gives the time now, whatever it is given.
        if (node.callee.type === "Identifier" && node.callee.name === "Date") read(node, "Date()");
        if (!isQuery(node.callee)) return;
        const definition = resolve(node.arguments[0]);
        if (definition?.type !== "ObjectExpression") return void handlers.add(definition);
        const handler = definition.properties.find(item => item.type === "Property" && !item.computed && (item.key.name ?? item.key.value) === "handler");
        handlers.add(resolve(handler?.value));
      },
      NewExpression(node) {
        if (node.callee.type === "Identifier" && node.callee.name === "Date" && !node.arguments.length) read(node, "new Date()");
      },
      MemberExpression(node) {
        const what = sourceCode.getText(node).replace("?.", ".").replace(/^globalThis\./, "");
        if (READS.has(what)) read(node, what);
      },
      "Program:exit"() {
        for (const { node, what } of reads) {
          let around = node.parent;
          while (around && !(FUNCTIONS.has(around.type) && handlers.has(around))) around = around.parent;
          if (around) context.report({ node, messageId: "read", data: { what } });
        }
      },
    };
  },
};
