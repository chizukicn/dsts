import process from "node:process";
import { stripVTControlCharacters, styleText } from "node:util";
import { TextPrompt } from "@clack/core";
import { box, isCancel, log, outro, select, spinner } from "@clack/prompts";
import { createOpenAICompatible, ReAct, Signature, streamify } from "@dsts/core";
import { z } from "zod";
import { runBash } from "./bash";

async function main(): Promise<void> {
  const { OPENAI_BASE_URL: baseURL, OPENAI_API_KEY: apiKey, OPENAI_MODEL_NAME: modelName } = process.env;
  if (!baseURL?.trim() || !apiKey?.trim() || !modelName?.trim()) {
    throw new Error("Set OPENAI_BASE_URL, OPENAI_API_KEY, and OPENAI_MODEL_NAME in .env.local");
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error("Run this example in an interactive terminal.");
  }

  const turnSchema = z.object({ question: z.string(), answer: z.string() });
  const history: z.infer<typeof turnSchema>[] = [];
  const signature = Signature.with({
    instructions: "Answer the latest question clearly and briefly. Use the conversation history for follow-up questions. Use Bash when needed. Prefer pwd, ls, ls -la, or git status --short for workspace inspection. If a command was skipped, report it as unexecuted.",
    inputFields: z.object({ question: z.string().trim().min(1), history: z.array(turnSchema) }),
    outputFields: z.object({ answer: z.string().min(1) })
  });
  const compatible = createOpenAICompatible({ baseURL, apiKey });
  const lm = compatible(modelName);

  const readOnlyCommands = new Map([
    ["pwd", "pwd"],
    ["ls", "command ls"],
    ["ls -la", "command ls -la"],
    ["git status --short", "GIT_OPTIONAL_LOCKS=0 git --no-pager -c core.fsmonitor=false status --short"]
  ]);

  let activity: ReturnType<typeof spinner> | undefined;
  let toolQueue = Promise.resolve();

  const agent = new ReAct(signature, {
    maxIters: 4,
    tools: [{
      name: "bash",
      description: "Run a Bash command in the workspace. Use a standalone command such as pwd, ls, ls -la, or git status --short for read-only inspection.",
      parameters: z.strictObject({ command: z.string().trim().min(1).max(2000) }),
      execute({ command }, options) {
        const signal = options?.abortSignal;
        const action = toolQueue.then(async () => {
          signal?.throwIfAborted();
          activity?.clear();
          const automatic = readOnlyCommands.get(command);
          log.step(`Bash  ${JSON.stringify(command)}`);
          if (!automatic) {
            const decision = await select({
              message: "Shell command approval",
              signal,
              initialValue: "skip",
              options: [
                { value: "skip", label: "Skip command" },
                { value: "run", label: "Run once", hint: "Output is shared with the model" }
              ]
            });
            signal?.throwIfAborted();
            if (decision !== "run") {
              log.info("Command skipped");
              activity?.start("Waiting for the model");
              return { status: "denied", reason: "The user skipped this shell command." };
            }
          }

          activity?.start("Running Bash");
          try {
            const result = await runBash(automatic ?? command, signal);
            activity?.clear();
            const preview = stripVTControlCharacters(result.stdout || result.stderr).trim().split(/\r?\n/).slice(0, 5).join("\n");
            log.info(`Exit ${result.exitCode}${preview ? `\n${preview.slice(0, 400)}` : ""}`);
            return result;
          } finally {
            activity?.clear();
            if (!signal?.aborted) {
              activity?.start("Waiting for the model");
            }
          }
        });
        toolQueue = action.then(() => undefined, () => undefined);
        return action;
      }
    }]
  });

  const stream = streamify(agent, { listeners: ["answer"] });

  const commands = [
    { value: "/help", label: "/help", hint: "Show keyboard shortcuts" },
    { value: "/status", label: "/status", hint: "Show model and session details" },
    { value: "/clear", label: "/clear", hint: "Start a fresh conversation" },
    { value: "/exit", label: "/exit", hint: "Close the session" }
  ];

  function showStatus(): void {
    box(
      `Model      ${modelName}\nWorkspace  ${process.cwd()}\nHistory    ${history.length} completed turns`,
      "Session",
      { width: "auto", formatBorder: (border) => styleText("cyan", border) }
    );
  }

  async function readTask(): Promise<string | undefined> {
    let matches: typeof commands = [];
    let selected = 0;
    let escapedMenu = false;
    const prompt = new TextPrompt({
      validate: (value) => value?.trim() ? undefined : "Enter a task or press /.",
      render() {
        const marker = styleText("cyan", "›");
        if (this.state === "submit" || this.state === "cancel") {
          return `${marker} ${this.state === "submit" ? matches[selected]?.value ?? this.value ?? "" : ""}`;
        }
        const width = Math.max(12, Math.min((process.stdout.columns || 80) - 2, 76));
        const rule = styleText("gray", "─".repeat(width));
        const input = this.userInput ? this.userInputWithCursor : styleText("dim", "Ask a question or describe a task");
        const suggestions = matches.map(({ label, hint }, index) =>
          index === selected ? styleText("cyan", `› ${label}  ${hint}`) : `  ${label}  ${hint}`);
        const footer = this.error || (matches.length
          ? "↑↓ select  ·  Enter execute  ·  Esc close"
          : "/ commands  ·  Enter send  ·  Ctrl+C cancel");
        return [rule, `${marker} ${input}`, ...suggestions, rule, styleText("dim", footer)].join("\n");
      }
    });
    let previous = "";
    prompt.on("userInput", (value) => {
      if (value === previous) {
        return;
      }
      previous = value;
      matches = value.startsWith("/") ? commands.filter(({ value: command }) => command.startsWith(value)) : [];
      selected = 0;
    });
    prompt.on("key", (_character, key) => {
      if (!matches.length) {
        return;
      }
      if (key.name === "escape") {
        escapedMenu = true;
      } else if (key.name === "up" || key.name === "down") {
        const offset = key.name === "up" ? -1 : 1;
        selected = (selected + offset + matches.length) % matches.length;
      }
    });

    const input = await prompt.prompt();
    if (escapedMenu) {
      return "";
    }
    return isCancel(input) ? undefined : matches[selected]?.value ?? input?.trim();
  }

  box(
    `${styleText("bold", modelName)}\n${styleText("dim", process.cwd())}`,
    "DSPy Terminal",
    { width: "auto", formatBorder: (border) => styleText("cyan", border) }
  );

  while (true) {
    const question = await readTask();
    if (question === undefined || question === "/exit") {
      break;
    }
    if (!question) {
      continue;
    }

    if (question.startsWith("/")) {
      switch (question) {
        case "/help":
          box("Press / to choose a command.\nUse ↑ and ↓ to navigate, then Enter to select.\nCtrl+C cancels an active request.", "Keyboard shortcuts");
          break;
        case "/status":
          showStatus();
          break;
        case "/clear":
          history.length = 0;
          log.info("Conversation cleared");
          break;
        default:
          log.warn("Unknown command. Enter /help to see available commands.");
      }
      continue;
    }

    const request = new AbortController();
    const abortSignal = AbortSignal.any([request.signal, AbortSignal.timeout(45_000)]);
    let answer: string | undefined;
    let rendered = "";
    const cancel = () => request.abort();
    process.on("SIGINT", cancel);
    try {
      activity = spinner({ signal: abortSignal, onCancel: cancel });
      activity.start("Waiting for the model");
      for await (const event of stream({ question, history }, { lm, abortSignal })) {
        if (event.type === "field-delta") {
          if (!rendered) {
            activity.clear();
            log.step("Assistant");
          }
          process.stdout.write(stripVTControlCharacters(event.delta));
          rendered += event.delta;
        } else {
          answer = event.prediction.values.answer;
        }
      }
      activity.clear();
      if (rendered) {
        process.stdout.write("\n");
      }
      if (answer !== undefined && answer !== rendered) {
        log.message(stripVTControlCharacters(answer));
      }
      if (answer !== undefined) {
        history.push({ question, answer });
        if (history.length > 12) {
          history.shift();
        }
      }
    } catch (error) {
      activity?.clear();
      if (rendered) {
        process.stdout.write("\n");
      }
      log.warn(request.signal.aborted
        ? "Request cancelled"
        : error instanceof Error ? stripVTControlCharacters(error.message) : "Request failed");
    } finally {
      activity?.clear();
      activity = undefined;
      process.off("SIGINT", cancel);
    }
  }

  outro("Session closed");
}

await main();
