import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypeScript from "eslint-config-next/typescript";

// Local QA artifacts are gitignored; they are not application sources.
const eslintConfig = [
  { ignores: [".qa/**"] },
  ...nextVitals,
  ...nextTypeScript,
];

export default eslintConfig;
