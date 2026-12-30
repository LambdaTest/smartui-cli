export function findDuplicateNames(names: string[]): string[] {
    const seen = new Set<string>();
    const duplicates = new Set<string>();
    for (const name of names.map(name => name.trim())) {
        if (name && seen.has(name)) duplicates.add(name);
        seen.add(name);
    }
    return [...duplicates];
}
