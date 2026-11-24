import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

const user = (text: string) => ({ messages: [{ role: "user" as const, content: { type: "text" as const, text } }] });

const NEW_SYSTEM = `Help me set up a new growing system in Rhizel.

1. Call list_places to see my rooms and racks; ask which room (and rack, if any) it goes in. Use create_location only if I want a new room.
2. Read rhizel://docs/build-template and rhizel://docs/water-safety. Ask me what I need for create_system: the type, a name, the container (shape, inside dimensions in mm, volume in litres) and the site layout. Check the container fits its tray as the template says.
3. Call create_system. A water system starts as "commissioning".
4. Explain the 48 h paper-towel leak test (WS-VER-01, in rhizel://docs/grow/dwc-setup): fill to the working level, mark the level, set it on dry paper towels for 48 hours. If it isn't on a rack, it needs its own battery water alarm.
5. Call add_reminder on the system for 2 days from today (whats_due tells you my local date) to check the towels.
Don't record the leak test now: that happens after the 48 hours, with my own confirmation (the leak_test_result prompt).`;

const MAINTENANCE = `Walk me through today's care in Rhizel.

1. Call whats_due and read rhizel://docs/grow/maintenance.
2. Go room by room, late things first: for each task say what to do in one or two lines (the hint has amounts like litres or the pH target).
3. When I say something is done, call complete_task (a reading task needs the values I measured). If I want to put something off, use snooze_task.
4. If I give you readings, log them with log_reading; out-of-range values open an adjust task by themselves, so tell me what to adjust.
Ask before logging anything I didn't clearly say I did.`;

const leakTestResult = (systemId?: string) => `I want to record the result of a 48 h leak test in Rhizel.

1. ${systemId ? `The system is ${systemId}; call get_system on it.` : "Ask which system, use find to get its id, then call get_system."} Check it is "commissioning" and look at when it was made.
2. Ask me what I saw, in my own words: were the paper towels completely dry (no damp spots), and is the water level still at the mark? If it isn't on a rack, does it have its own battery water alarm?
3. If anything was damp or the level dropped, it did NOT pass: don't record it. Help me find the leak and plan a new 48 h test (add_reminder).
4. Only if I clearly say it passed, call record_leak_test. If your client can ask me directly (elicitation), call it without owner_confirmation and let me answer there; otherwise pass my exact words as owner_confirmation. Never write the confirmation yourself.`;

/** Guided conversations the grower can start from their client (MB design §6.5). */
export function registerPrompts(server: McpServer): void {
  server.registerPrompt(
    "new_system",
    { title: "New system", description: "Set up a new growing system, then start its 48 h leak test" },
    () => user(NEW_SYSTEM),
  );
  server.registerPrompt(
    "leak_test_result",
    {
      title: "Leak test result",
      description: "Record a finished 48 h leak test, only with the grower's own confirmation",
      argsSchema: { system_id: z.string().optional().describe("The system's id, if known") },
    },
    ({ system_id }) => user(leakTestResult(system_id)),
  );
  server.registerPrompt(
    "maintenance",
    { title: "Maintenance", description: "Go through what's late and due today, room by room" },
    () => user(MAINTENANCE),
  );
}
