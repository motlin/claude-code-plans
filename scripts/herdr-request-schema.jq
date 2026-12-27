# Cuts herdr's API schema down to the requests this app sends, for tests/helpers/strict-herdr.ts.
# Run it again after a herdr upgrade, or when the app starts sending a method that is not listed here:
#
#   herdr api schema --json | jq --arg version "$(herdr --version | cut -d ' ' -f 2)" \
#     --from-file scripts/herdr-request-schema.jq > tests/fixtures/herdr-request-schema.json
#   just format

[
	"agent.prompt", "agent.send_keys", "events.subscribe", "layout.apply", "pane.clear_agent_authority", "pane.close",
	"pane.focus", "pane.get", "pane.process_info", "pane.read", "pane.report_agent", "pane.report_metadata",
	"pane.send_keys", "pane.send_text", "pane.split", "ping", "session.snapshot", "tab.close", "tab.create",
	"tab.focus", "tab.rename"
] as $methods
| def names: [.. | objects | .["$ref"]? | strings | split("/")[-1]] | unique;
.protocol as $protocol
| .schemas.request as $request
| ($request.oneOf
	| map(select(.properties.method.const | IN($methods[])) | {key: .properties.method.const, value: .properties.params})
	| from_entries) as $params
| ($params | names) as $used
| {names: $used, size: 0}
| until((.names | length) == .size;
	{size: (.names | length), names: (.names + ([$request["$defs"][.names[]]] | names) | unique)})
| .names as $all
| {
	version: $version,
	protocol: $protocol,
	params: $params,
	"$defs": ($request["$defs"] | with_entries(select(.key | IN($all[]))))
}
| walk(if type == "object" and has("$ref") then .["$ref"] |= sub("^#/schemas/request/"; "#/") else . end)
