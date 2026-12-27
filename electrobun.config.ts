import type {ElectrobunConfig} from "electrobun";
import packageJson from "./package.json";

const isDev = process.env.ELECTROBUN_BUILD_ENV === "dev";

export default {
    app: {
        name: isDev ? "Cheese Dev" : "Cheese",
        identifier: "dev.frontiertm.cheese",
        version: packageJson.version,
        description: "A desktop Minecraft Java proxy and packet workbench.",
    },
    build: {
        mainProcess: "bun",
        bun: {
            entrypoint: "src/main/index.ts",
            minify: !isDev,
            sourcemap: isDev ? "inline" : false,
        },
        copy: {
            "dist/index.html": "views/renderer/index.html",
            "dist/assets": "views/renderer/assets",
        },
        watchIgnore: ["dist/**"],
        win: {
            bundleCEF: false,
            icon: "assets/branding/icon.ico",
        },
        linux: {
            bundleCEF: false,
            icon: "assets/branding/icon.png",
        },
        mac: {
            bundleCEF: false,
            icons: "assets/branding/icon.iconset",
        },
    },
    runtime: {
        exitOnLastWindowClosed: true,
        activateOnLaunch: !isDev,
    },
} satisfies ElectrobunConfig;
