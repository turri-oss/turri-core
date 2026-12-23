/**
 * Error classes for the plain language parser and validator.
 * Implements `plain:parse-module`, `plain:import-templates`, `plain:bind-scenarios`,
 * `plain:select-context`, and `plain:expand-source`.
 */

// plain:parse-module: syntax error in plain source or frontmatter
export class PlainSyntaxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlainSyntaxError";
  }
}

// plain:parse-module: unsupported large base64 blob in plain source
export class UnsupportedBase64Content extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsupportedBase64Content";
  }
}

// plain:parse-module: referenced module file does not exist
export class ModuleDoesNotExistError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModuleDoesNotExistError";
  }
}

// plain:parse-module: missing functional specs section
export class MissingFunctionalitiesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MissingFunctionalitiesError";
  }
}

// plain:import-templates: imported module illegally declares functional specs
export class ImportedModuleWithFunctionalitiesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportedModuleWithFunctionalitiesError";
  }
}

// plain:bind-scenarios: missing test plain file for a functional spec
export class MissingTestPlainFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MissingTestPlainFileError";
  }
}

// plain:select-context: invalid frid argument
export class InvalidFridArgument extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidFridArgument";
  }
}

// plain:expand-source: invalid liquid variable name
export class InvalidLiquidVariableName extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidLiquidVariableName";
  }
}
