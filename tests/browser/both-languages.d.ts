// "?both" gives a test page a text file as written; without it the browser gets an empty record (scripts/text-files.ts).
declare module "*/shared-copy.ts?both" { export * from "@/lib/shared-copy"; }
declare module "*/customer-copy.ts?both" { export * from "@/lib/customer-copy"; }
