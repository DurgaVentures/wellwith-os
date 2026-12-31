# Active workflow canvas and next-version draft

- The current active workflow remains one immutable published configuration with its existing activation epoch. Viewing uses the verified active root/head/publication manifest; it never sends, executes, or writes.
- **Edit new version** opens a separate unsaved draft. Explicit Save requires the exact source workflow, publication version, graph digest and activation epoch still current. The new draft stores immutable lineage; the live workflow is unchanged.
- Generic activation and own-number start are unavailable for derived next-version drafts until the separate exact atomic Replace-current workflow is released. Configuration-only publication remains available.
- The main list keeps all active/new/edited drafts visible and collapses fully published inactive configurations and archived drafts. History and runtime controls remain accessible. No permanent-delete behavior or new runtime is included.
- This release changes only the existing management callable and browser presentation; no Firestore indexes/rules, IAM, provider/worker, live runtime, payment or order changes.
