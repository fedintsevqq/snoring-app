import ts from "typescript";

export function uiTestNames(source) {
  const file = ts.createSourceFile(
    "ui.test.tsx",
    source,
    ts.ScriptTarget.Latest,
    true,
  );
  const names = [];
  for (const statement of file.statements) {
    if (
      !ts.isExpressionStatement(statement) ||
      !ts.isCallExpression(statement.expression)
    )
      continue;
    const call = statement.expression;
    if (!ts.isIdentifier(call.expression) || call.expression.text !== "test")
      continue;
    const name = call.arguments[0];
    if (
      !name ||
      !ts.isStringLiteralLike(name) ||
      !name.text.trim() ||
      names.includes(name.text)
    )
      throw new Error("UI tests must have unique, nonempty literal names.");
    names.push(name.text);
  }
  return names;
}

export function uiPassed(result, name) {
  return (
    result.status === 0 &&
    (result.stdout ?? "")
      .split(/\r?\n/)
      .some(
        (line) =>
          /^ok \d+ - /.test(line) && line.replace(/^ok \d+ - /, "") === name,
      )
  );
}
