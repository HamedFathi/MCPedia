export interface DefaultExcludeGroup {
  comment: string;
  patterns: readonly string[];
}

export const CREDENTIAL_FILE_EXCLUDES: readonly string[] = [
  "**/.env",
  "**/.env.local",
  "**/.env.*.local",
  "**/.npmrc",
  "**/.pypirc",
  "**/.netrc",
  "**/.git-credentials",
  "**/*.pem",
  "**/*.key",
  "**/*.p12",
  "**/*.pfx",
  "**/id_rsa",
  "**/id_dsa",
  "**/id_ecdsa",
  "**/id_ecdsa_sk",
  "**/id_ed25519",
  "**/id_ed25519_sk",
];

/**
 * Recommended low-signal, generated, local-only, or sensitive paths that a
 * codebase RAG normally should not embed. These are configuration defaults,
 * not hard-coded bans: users may remove a pattern when that content matters.
 */
export const DEFAULT_FILE_EXCLUDE_GROUPS: readonly DefaultExcludeGroup[] = [
  {
    comment: "Installed dependencies and vendored third-party code.",
    patterns: ["**/node_modules/**", "**/vendor/**"],
  },
  {
    comment: "Version-control internals and low-signal ignore metadata.",
    patterns: [
      "**/.git/**",
      "**/.svn/**",
      "**/.hg/**",
      "**/.gitignore",
      "**/.gitattributes",
      "**/.gitkeep",
      "**/.dockerignore",
      "**/.npmignore",
      "**/.eslintignore",
      "**/.prettierignore",
      "**/.stylelintignore",
      "**/.rgignore",
      "**/.ignore",
    ],
  },
  {
    comment: "Generated build, framework, coverage, virtual-environment, and cache output.",
    patterns: [
      "**/dist/**",
      "**/build/**",
      "**/out/**",
      "**/obj/**",
      "**/target/**",
      "**/.next/**",
      "**/.nuxt/**",
      "**/.svelte-kit/**",
      "**/.angular/**",
      "**/.dart_tool/**",
      "**/.gradle/**",
      "**/.terraform/**",
      "**/.serverless/**",
      "**/coverage/**",
      "**/.cache/**",
      "**/.turbo/**",
      "**/.pytest_cache/**",
      "**/.mypy_cache/**",
      "**/.ruff_cache/**",
      "**/__pycache__/**",
      "**/.venv/**",
      "**/venv/**",
    ],
  },
  {
    comment: "Generated dependency lockfiles; remove a pattern when dependency forensics matter.",
    patterns: [
      "**/package-lock.json",
      "**/npm-shrinkwrap.json",
      "**/pnpm-lock.yaml",
      "**/yarn.lock",
      "**/bun.lock",
      "**/bun.lockb",
      "**/Cargo.lock",
      "**/composer.lock",
      "**/Gemfile.lock",
      "**/Pipfile.lock",
      "**/poetry.lock",
      "**/uv.lock",
      "**/packages.lock.json",
    ],
  },
  {
    comment: "Bundles, source maps, logs, temporary files, and operating-system clutter.",
    patterns: [
      "**/*.min.js",
      "**/*.min.css",
      "**/*.map",
      "**/*.log",
      "**/*.tmp",
      "**/*.temp",
      "**/*.swp",
      "**/*.swo",
      "**/*~",
      "**/.DS_Store",
      "**/Thumbs.db",
      "**/desktop.ini",
    ],
  },
  {
    comment: "Local secrets and private credentials; .env.example remains indexable.",
    patterns: CREDENTIAL_FILE_EXCLUDES,
  },
] as const;

export const DEFAULT_FILE_EXCLUDES = DEFAULT_FILE_EXCLUDE_GROUPS.flatMap((group) => [
  ...group.patterns,
]);
