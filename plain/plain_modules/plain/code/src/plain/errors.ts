// :Plain: func-id: parse-module
export class PlainSyntaxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlainSyntaxError";
  }
}

// :Plain: func-id: parse-module
export class UnsupportedBase64Content extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsupportedBase64Content";
  }
}

// :Plain: func-id: parse-module
export class ModuleDoesNotExistError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModuleDoesNotExistError";
  }
}

// :Plain: func-id: parse-module
export class MissingFunctionalitiesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MissingFunctionalitiesError";
  }
}

// :Plain: func-id: import-templates
export class ImportedModuleWithFunctionalitiesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportedModuleWithFunctionalitiesError";
  }
}

// :Plain: func-id: bind-scenarios
export class MissingTestPlainFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MissingTestPlainFileError";
  }
}

// :Plain: func-id: select-context
export class InvalidFridArgument extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidFridArgument";
  }
}

// :Plain: func-id: expand-source
export class InvalidLiquidVariableName extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidLiquidVariableName";
  }
}
