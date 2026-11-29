# Changelog

## [0.2.3](https://github.com/bcit-tlu/hriv/compare/restore-validation-v0.2.2...restore-validation-v0.2.3) (2026-11-29)


### Bug Fixes

* **restore-validation:** pin Barman recovery sidecar resources ([#2009](https://github.com/bcit-tlu/hriv/issues/2009)) ([56b2f06](https://github.com/bcit-tlu/hriv/commit/56b2f06158c87c53ba5430274a4e6f70c473a3b7))
* **restore-validation:** reject incompatible operational image pins ([#2006](https://github.com/bcit-tlu/hriv/issues/2006)) ([88f1ced](https://github.com/bcit-tlu/hriv/commit/88f1ced380ff156f9981377a500c548dccf57e51))

## [0.2.2](https://github.com/bcit-tlu/hriv/compare/restore-validation-v0.2.1...restore-validation-v0.2.2) (2026-11-11)


### Documentation

* fix README table padding so prettier check passes ([#1839](https://github.com/bcit-tlu/hriv/issues/1839)) ([409c234](https://github.com/bcit-tlu/hriv/commit/409c234b4eb3c4449fa4d2c51360428c0fb750a9))

## [0.2.1](https://github.com/bcit-tlu/hriv/compare/restore-validation-v0.2.0...restore-validation-v0.2.1) (2026-11-08)


### Bug Fixes

* **restore-validation:** accept barman-cloud plugin backup IDs in CNPG_BACKUP_ID_RE ([#1804](https://github.com/bcit-tlu/hriv/issues/1804)) ([bdda2ad](https://github.com/bcit-tlu/hriv/commit/bdda2ad7fc9e32026a8bff8eaf95c2f68c18947c))

## [0.2.0](https://github.com/bcit-tlu/hriv/compare/restore-validation-v0.1.18...restore-validation-v0.2.0) (2026-11-08)


### Features

* **restore-validation:** validate the restored Alembic head against the manifest ([#1796](https://github.com/bcit-tlu/hriv/issues/1796)) ([d1812dc](https://github.com/bcit-tlu/hriv/commit/d1812dc6b9863e83a9493eadfc6eaceb83f0843f))

## [0.1.18](https://github.com/bcit-tlu/hriv/compare/restore-validation-v0.1.17...restore-validation-v0.1.18) (2026-11-04)


### Bug Fixes

* join barman serverName into restore-validation catalog prefix ([#1751](https://github.com/bcit-tlu/hriv/issues/1751)) ([84cef18](https://github.com/bcit-tlu/hriv/commit/84cef18e474ee3ca393c6f96f6a6e604e9c0ddb9))

## [0.1.17](https://github.com/bcit-tlu/hriv/compare/restore-validation-v0.1.16...restore-validation-v0.1.17) (2026-11-04)


### Bug Fixes

* bind explicit CNPG backupID for cross-timeline restores ([#1747](https://github.com/bcit-tlu/hriv/issues/1747)) ([b5e0517](https://github.com/bcit-tlu/hriv/commit/b5e0517b98f90ea84a2e306165522cc56120c2d5))

## [0.1.16](https://github.com/bcit-tlu/hriv/compare/restore-validation-v0.1.15...restore-validation-v0.1.16) (2026-10-29)


### Bug Fixes

* **restore-validation:** count children vanished mid-cleanup as removed ([#1707](https://github.com/bcit-tlu/hriv/issues/1707)) ([82f7c13](https://github.com/bcit-tlu/hriv/commit/82f7c132a72e67f9cb7b992271f5e4bfeb9cbd18))

## [0.1.15](https://github.com/bcit-tlu/hriv/compare/restore-validation-v0.1.14...restore-validation-v0.1.15) (2026-09-28)


### Documentation

* prettier-format domain-model.md ([#1435](https://github.com/bcit-tlu/hriv/issues/1435)) ([1a9fd81](https://github.com/bcit-tlu/hriv/commit/1a9fd810aaad697e9f73d096cbd1c207815fbab7))

## [0.1.14](https://github.com/bcit-tlu/hriv/compare/restore-validation-v0.1.13...restore-validation-v0.1.14) (2026-09-25)


### Bug Fixes

* **security:** update fixable Python deps and slim backup/restore-validation images ([#1374](https://github.com/bcit-tlu/hriv/issues/1374)) ([899e1fb](https://github.com/bcit-tlu/hriv/commit/899e1fbc2ad6f0c16f6f6444ea1b24e4c432de90))

## [0.1.13](https://github.com/bcit-tlu/hriv/compare/restore-validation-v0.1.12...restore-validation-v0.1.13) (2026-09-24)


### Documentation

* note backupChild pin bump in release flow ([#1336](https://github.com/bcit-tlu/hriv/issues/1336)) ([6410d97](https://github.com/bcit-tlu/hriv/commit/6410d97e2290f98cc563527709b309e253da9922))

## [0.1.12](https://github.com/bcit-tlu/hriv/compare/restore-validation-v0.1.11...restore-validation-v0.1.12) (2026-09-23)


### Documentation

* split AGENTS.md into per-directory rules and modularize testing-hriv skill ([#1349](https://github.com/bcit-tlu/hriv/issues/1349)) ([c472292](https://github.com/bcit-tlu/hriv/commit/c4722924ccb04f03ffd6c2a602e7f74fb23c061e))

## [0.1.11](https://github.com/bcit-tlu/hriv/compare/restore-validation-v0.1.10...restore-validation-v0.1.11) (2026-09-14)


### Bug Fixes

* extend consistency deadline and report missing job pods distinctly ([#1293](https://github.com/bcit-tlu/hriv/issues/1293)) ([a18f946](https://github.com/bcit-tlu/hriv/commit/a18f9467563a72dcd44b37ac258313f757e717cb))

## [0.1.10](https://github.com/bcit-tlu/hriv/compare/restore-validation-v0.1.9...restore-validation-v0.1.10) (2026-09-14)


### Bug Fixes

* read job result logs by tail_lines instead of limit_bytes ([#1289](https://github.com/bcit-tlu/hriv/issues/1289)) ([ef5a139](https://github.com/bcit-tlu/hriv/commit/ef5a139d3af5637e520cd24a3f009a716e5e0c51))

## [0.1.9](https://github.com/bcit-tlu/hriv/compare/restore-validation-v0.1.8...restore-validation-v0.1.9) (2026-09-14)


### Bug Fixes

* close create-then-verify ownership gaps in child-resource binding ([#1286](https://github.com/bcit-tlu/hriv/issues/1286)) ([880e6bc](https://github.com/bcit-tlu/hriv/commit/880e6bc0acf40eb4244ebb37947a94aa45fdbfd7))

## [0.1.8](https://github.com/bcit-tlu/hriv/compare/restore-validation-v0.1.7...restore-validation-v0.1.8) (2026-09-14)


### Bug Fixes

* read job pod logs as raw bytes to skip client JSON mangling ([#1284](https://github.com/bcit-tlu/hriv/issues/1284)) ([6721b99](https://github.com/bcit-tlu/hriv/commit/6721b99cc7e8831a838844a31ec847fedf3ff4d3))

## [0.1.7](https://github.com/bcit-tlu/hriv/compare/restore-validation-v0.1.6...restore-validation-v0.1.7) (2026-09-14)


### Bug Fixes

* tolerate transient job-result reads right after pod termination ([#1282](https://github.com/bcit-tlu/hriv/issues/1282)) ([9184712](https://github.com/bcit-tlu/hriv/commit/9184712578b980e2ce32637c29642da7018f1e96))

## [0.1.6](https://github.com/bcit-tlu/hriv/compare/restore-validation-v0.1.5...restore-validation-v0.1.6) (2026-09-13)


### Bug Fixes

* **restore-validation:** un-wedge retained cleanup for runs with recorded job pods ([#1280](https://github.com/bcit-tlu/hriv/issues/1280)) ([d809810](https://github.com/bcit-tlu/hriv/commit/d8098109ea05bfe0c8fd324e61da4be29457dc09))

## [0.1.5](https://github.com/bcit-tlu/hriv/compare/restore-validation-v0.1.4...restore-validation-v0.1.5) (2026-09-13)


### Bug Fixes

* publish post-fence recovery boundary ([#1277](https://github.com/bcit-tlu/hriv/issues/1277)) ([3cb13df](https://github.com/bcit-tlu/hriv/commit/3cb13dfa4f7ce6e2de3c4b82cde8de1202ebaa29))

## [0.1.4](https://github.com/bcit-tlu/hriv/compare/restore-validation-v0.1.3...restore-validation-v0.1.4) (2026-09-12)


### Bug Fixes

* **restore-validation:** require tagged PostgreSQL image ([#1274](https://github.com/bcit-tlu/hriv/issues/1274)) ([373faf6](https://github.com/bcit-tlu/hriv/commit/373faf676dbb040b4226a4003296aee13fa9c6c2))
* **restore-validation:** validate PostgreSQL image tag ([#1276](https://github.com/bcit-tlu/hriv/issues/1276)) ([12a1764](https://github.com/bcit-tlu/hriv/commit/12a1764c00a61d234dd05a8361f4a87dc5d27ec5))

## [0.1.3](https://github.com/bcit-tlu/hriv/compare/restore-validation-v0.1.2...restore-validation-v0.1.3) (2026-09-12)


### Bug Fixes

* **restore-validation:** rotate immutable ConfigMaps to v5 ([#1271](https://github.com/bcit-tlu/hriv/issues/1271)) ([2967e24](https://github.com/bcit-tlu/hriv/commit/2967e24b55ef42e21d8ab4b35e84c83dd28b7367))

## [0.1.2](https://github.com/bcit-tlu/hriv/compare/restore-validation-v0.1.1...restore-validation-v0.1.2) (2026-09-12)


### Bug Fixes

* **restore-validation:** accept long digest-pinned image refs ([#1269](https://github.com/bcit-tlu/hriv/issues/1269)) ([baae528](https://github.com/bcit-tlu/hriv/commit/baae528cef13a5b4e571a5dfee3d2b92f1bd0862))
* **restore-validation:** rotate immutable configmaps to v3 ([#1267](https://github.com/bcit-tlu/hriv/issues/1267)) ([42e22ad](https://github.com/bcit-tlu/hriv/commit/42e22ad85d5f6ad30e2639fdb843771b1cc13faf))
* **restore-validation:** rotate immutable configmaps to v4 ([#1270](https://github.com/bcit-tlu/hriv/issues/1270)) ([7bb2791](https://github.com/bcit-tlu/hriv/commit/7bb279191a0b29c3369e5d2eeab408c5189e752f))

## [0.1.1](https://github.com/bcit-tlu/hriv/compare/restore-validation-v0.1.0...restore-validation-v0.1.1) (2026-09-12)


### Bug Fixes

* **restore-validation:** serialize lease times as MicroTime ([#1266](https://github.com/bcit-tlu/hriv/issues/1266)) ([b603405](https://github.com/bcit-tlu/hriv/commit/b6034053f9d1a5151fc00a36f8493da4f920446d))
* **restore:** bound Helm chart label ([#1264](https://github.com/bcit-tlu/hriv/issues/1264)) ([f307323](https://github.com/bcit-tlu/hriv/commit/f307323bb019ced1a0662e734c68f1e7544df929))

## 0.1.0 (2026-09-12)


### Features

* **restore:** operate weekly core recovery drills ([#1261](https://github.com/bcit-tlu/hriv/issues/1261)) ([b9b8500](https://github.com/bcit-tlu/hriv/commit/b9b85009b8cbd02ae06613ac991b4239b004c749))
* **restore:** orchestrate isolated core recovery ([#1259](https://github.com/bcit-tlu/hriv/issues/1259)) ([08bd4ee](https://github.com/bcit-tlu/hriv/commit/08bd4ee2dc066ddb371726b31a45ba2f093a08dc))


### Bug Fixes

* triggering CI build for all components ([#937](https://github.com/bcit-tlu/hriv/issues/937)) ([2f5745a](https://github.com/bcit-tlu/hriv/commit/2f5745a1845399f7cb964cfa73999483d1f7624b))

## 0.0.0

- Add the issue #1251 core-only restore-validation controller and chart integration.
- Use deployed CNPG `targetTLI`, fixed validation-local Barman source authority, read-only Azure credentials, and fresh generated superuser credentials.
- Add strict profile/policy/template and machine schemas, psycopg database/consistency children, Pod-log result ownership checks, quota preflight, and asynchronous cleanup.
- Preserve the explicit `core_succeeded` boundary without advancing `last_complete_success`.
