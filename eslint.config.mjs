import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypeScript from "eslint-config-next/typescript";

// Local QA and native compiler outputs are not application sources.
const eslintConfig = [
  { ignores: [".qa/**", "src-tauri/target/**", "src-tauri/gen/**"] },
  ...nextVitals,
  ...nextTypeScript,
];

export default eslintConfig;
