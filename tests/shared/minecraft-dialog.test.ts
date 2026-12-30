import { describe, expect, test } from "bun:test";
import { normalizeDialogType, parseDialogView } from "@shared/minecraft";

function str(value: string) {
  return { type: "string", value };
}

function compound(value: Record<string, unknown>) {
  return { type: "compound", value };
}

function listOfCompounds(entries: Record<string, unknown>[]) {
  return {
    type: "list",
    value: {
      type: "compound",
      value: entries.map((entry) => compound(entry)),
    },
  };
}

function textComponent(text: string, color?: string) {
  return composite({
    text: str(text),
    ...(color ? { color: str(color) } : {}),
  });
}

function composite(value: Record<string, unknown>) {
  return compound(value);
}

describe("Minecraft dialog parsing", () => {
  test("normalizes dialog type namespaces", () => {
    expect(normalizeDialogType("notice")).toBe("minecraft:notice");
    expect(normalizeDialogType("minecraft:confirmation")).toBe("minecraft:confirmation");
    expect(normalizeDialogType("custom:dialog")).toBe("custom:dialog");
    expect(normalizeDialogType("")).toBe("minecraft:notice");
  });

  test("parses inline 1.21.6+ dialog NBT with body, inputs, and buttons", () => {
    const dialogNbt = compound({
      type: str("minecraft:multi_action"),
      title: textComponent("Choose a Kit", "gold"),
      body: listOfCompounds([
        {
          type: str("minecraft:plain_message"),
          contents: textComponent("Pick one starter kit. ", "gray"),
        },
        {
          type: str("minecraft:item"),
          item: compound({ id: str("minecraft:diamond"), count: { type: "int", value: 3 } }),
          description: textComponent("Starter diamonds", "aqua"),
        },
      ]),
      inputs: listOfCompounds([
        {
          type: str("minecraft:boolean"),
          key: str("hardcore"),
          label: textComponent("Hardcore mode"),
          initial: { type: "byte", value: 1 },
          on_true: textComponent("Enabled", "red"),
          on_false: textComponent("Disabled"),
        },
        {
          type: str("minecraft:single_option"),
          key: str("kit"),
          label: textComponent("Kit"),
          options: listOfCompounds([
            {
              id: str("miner"),
              display: textComponent("Miner"),
              initial: { type: "byte", value: 0 },
            },
            {
              id: str("builder"),
              display: textComponent("Builder"),
              initial: { type: "byte", value: 1 },
            },
          ]),
        },
        {
          type: str("minecraft:number_range"),
          key: str("amount"),
          label: textComponent("Amount"),
          start: { type: "float", value: 1 },
          end: { type: "float", value: 10 },
          step: { type: "float", value: 1 },
          initial: { type: "float", value: 4 },
        },
        {
          type: str("minecraft:text"),
          key: str("note"),
          label: str("Note"),
          label_visible: { type: "byte", value: 0 },
          initial: str("\u00a7aHello"),
          max_length: { type: "int", value: 24 },
        },
      ]),
      actions: listOfCompounds([
        { label: textComponent("Miner", "green"), tooltip: textComponent("Stone and iron") },
        { label: textComponent("Builder", "yellow"), width: { type: "int", value: 120 } },
      ]),
      exit_action: compound({ label: str("Cancel") }),
      columns: { type: "int", value: 2 },
      button_width: { type: "int", value: 100 },
      can_close_with_escape: { type: "byte", value: 0 },
      pause: { type: "byte", value: 1 },
    });

    const dialog = parseDialogView(dialogNbt);
    expect(dialog).not.toBeNull();
    if (!dialog) return;

    expect(dialog.type).toBe("minecraft:multi_action");
    expect(dialog.title).toBe("Choose a Kit");
    expect(dialog.titleMotd).toContain("\u00a76Choose a Kit");
    expect(dialog.pause).toBe(true);
    expect(dialog.canCloseWithEscape).toBe(false);
    expect(dialog.columns).toBe(2);
    expect(dialog.buttonWidth).toBe(100);

    expect(dialog.body).toHaveLength(2);
    expect(dialog.body[0]).toMatchObject({ kind: "text", text: "Pick one starter kit. " });
    expect(dialog.body[0]?.textMotd).toContain("\u00a77");
    expect(dialog.body[1]).toMatchObject({
      kind: "item",
      text: "Starter diamonds",
      itemId: "minecraft:diamond",
      itemCount: 3,
    });

    expect(dialog.inputs).toHaveLength(4);
    expect(dialog.inputs[0]).toMatchObject({
      type: "boolean",
      key: "hardcore",
      label: "Hardcore mode",
      labelVisible: true,
      initial: true,
      valueText: "Enabled",
    });
    expect(dialog.inputs[0]?.options.map((option) => option.label)).toEqual([
      "Enabled",
      "Disabled",
    ]);

    expect(dialog.inputs[1]).toMatchObject({
      type: "single_option",
      key: "kit",
      initial: "builder",
      valueText: "Builder",
    });
    expect(dialog.inputs[1]?.options.map((option) => [option.id, option.initial])).toEqual([
      ["miner", false],
      ["builder", true],
    ]);

    expect(dialog.inputs[2]).toMatchObject({
      type: "number_range",
      key: "amount",
      initial: 4,
      valueText: "4",
      start: 1,
      end: 10,
      step: 1,
    });

    expect(dialog.inputs[3]).toMatchObject({
      type: "text",
      key: "note",
      label: "Note",
      labelVisible: false,
      initial: "\u00a7aHello",
      maxLength: 24,
    });
    expect(dialog.inputs[3]?.valueMotd).toContain("\u00a7aHello");

    expect(dialog.buttons).toHaveLength(2);
    expect(dialog.buttons[0]).toMatchObject({
      label: "Miner",
      tooltip: "Stone and iron",
    });
    expect(dialog.buttons[1]).toMatchObject({ label: "Builder", width: 120 });
    expect(dialog.exitButton?.label).toBe("Cancel");
  });

  test("unwraps holder data and show_dialog wrappers", () => {
    const data = compound({
      type: str("minecraft:notice"),
      title: textComponent("Server Notice", "red"),
      body: listOfCompounds([
        { type: str("minecraft:plain_message"), contents: textComponent("Restart soon") },
      ]),
    });

    const holder = parseDialogView({ dialog: { data } });
    expect(holder?.title).toBe("Server Notice");
    expect(holder?.body[0]?.text).toBe("Restart soon");
    expect(holder?.buttons.map((button) => button.label)).toEqual(["OK"]);

    const wrapped = parseDialogView(compound({ dialog: data }));
    expect(wrapped?.title).toBe("Server Notice");

    const configuration = parseDialogView({ dialog: data });
    expect(configuration?.title).toBe("Server Notice");
  });

  test("returns null for registry-id-only dialog references", () => {
    expect(parseDialogView({ dialog: 3 })).toBeNull();
    expect(parseDialogView({ dialog: { dialog: 3 } })).toBeNull();
    expect(parseDialogView({ dialog: { dialogId: 3 } })).toBeNull();
    expect(parseDialogView({ dialog: "minecraft:server_links" })).toBeNull();
    expect(parseDialogView(null)).toBeNull();
    expect(parseDialogView({ random: true })).toBeNull();
  });

  test("parses confirmation and server-links dialog shapes", () => {
    const confirmation = parseDialogView({
      type: "confirmation",
      title: "Confirm purchase",
      body: "Spend 100 coins?",
      yes: { label: "Buy" },
      no: { label: "Cancel" },
    });
    expect(confirmation?.buttons.map((button) => button.label)).toEqual(["Buy", "Cancel"]);
    expect(confirmation?.columns).toBe(2);

    const serverLinks = parseDialogView({
      type: "minecraft:server_links",
      title: "Links",
      exit_action: { label: "Close" },
      columns: 2,
    });
    expect(serverLinks?.buttons.map((button) => button.label)).toEqual(["OK"]);
    expect(serverLinks?.exitButton?.label).toBe("Close");
  });
});
