// POSIX shell preview only. Every user-controlled value stays inside one
// argument, even if it contains a quote, a glob or an option-looking name.
function keyhubCommand(mode, fields) {
  const quote = (value) => {
    if (/[\x00-\x1f\x7f]/.test(value)) throw new Error("invalid");
    return "'" + value.replaceAll("'", "'\\''") + "'";
  };
  const arg = (flag, value) => value ? " --" + flag + "=" + quote(value) : "";
  const { name, group, slug, models, aliases, budget, cycle, env } = fields;
  if (!name) return "";
  if (mode === "move") {
    if (!group) return "";
    if (name.startsWith("-") || /\s/.test(name)) throw new Error("keyId");
    return "npx magpie-keyhub keys move " + quote(name) + arg("group", group);
  }
  if (mode !== "key" && mode !== "group") throw new Error("invalid");
  const create = mode === "group" ? "groups create" : "keys create";
  let cmd = "npx magpie-keyhub " + create + arg("name", name);
  if (mode === "group") {
    if (slug && !/^[a-z0-9\u4e00-\u9fa5_][a-z0-9\u4e00-\u9fa5_-]{0,47}$/.test(slug)) throw new Error("invalidSlug");
    cmd += arg("slug", slug) + arg("parent", group);
  } else {
    cmd += arg("group", group);
  }
  if (aliases && aliases.split(",").some((pair) => !/^[^=,\s]+=[^=,\s]+$/.test(pair.trim()))) {
    throw new Error("invalidAliases");
  }
  cmd += arg("models", models) + arg("aliases", aliases);
  if (budget) {
    if (!Number.isFinite(Number(budget)) || Number(budget) <= 0 || !["day", "week", "month"].includes(cycle)) {
      throw new Error("invalidBudget");
    }
    cmd += arg("budget", budget) + arg("period", cycle);
  }
  if (mode === "key") cmd += arg("write-env", env);
  return cmd;
}
