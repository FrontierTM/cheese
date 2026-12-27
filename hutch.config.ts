// @hutch cli=0.31.0 cottontail=0.7.3
export default {
    packageManager: "pnpm",
    scripts: {
        install: ["hutch", "install"],
        start: "bun run prepare:protocols && bun run scripts/hutch.ts electrobun prepare && bun run scripts/hutch.ts pm exec -- vite build && bun run scripts/hutch.ts electrobun dev",
        dev: "bun run prepare:protocols && bun run scripts/hutch.ts electrobun prepare && bun run scripts/hutch.ts pm exec -- vite build && bun run scripts/hutch.ts electrobun dev --watch",
        "dev:hmr": [
            "bun",
            "run",
            "scripts/hutch.ts",
            "pm",
            "exec",
            "--",
            "concurrently",
            "bun run scripts/hutch.ts run hmr",
            "bun run scripts/hutch.ts run start",
        ],
        hmr: "bun run scripts/hutch.ts electrobun prepare && bun run scripts/hutch.ts pm exec -- vite --port 5173",
        build: "bun run prepare:protocols && bun run scripts/hutch.ts electrobun prepare && bun run scripts/hutch.ts pm exec -- vite build && bun run scripts/hutch.ts electrobun build --env=stable",
        "build:canary": "bun run prepare:protocols && bun run scripts/hutch.ts electrobun prepare && bun run scripts/hutch.ts pm exec -- vite build && bun run scripts/hutch.ts electrobun build --env=canary",
    },
    electrobun: {
        version: "2.0.8",
    },
};
