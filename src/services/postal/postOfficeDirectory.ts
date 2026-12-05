export type PostalOffice = {
  officeName: string;
  officeType: string;
  deliveryStatus: string;
  circle: string;
  region: string;
  division: string;
};

type PostalDirectory = Record<string, PostalOffice[]>;

// Keep the 1.5 MB Karnataka directory out of the initial application bundle.
// Vite emits it as a separate asset and downloads it only when a valid PIN is entered.
let directoryPromise: Promise<PostalDirectory> | null = null;

async function loadDirectory(): Promise<PostalDirectory> {
  directoryPromise ??= import('../../data/karnataka-post-offices.json').then(
    (module) => module.default as PostalDirectory
  );
  return directoryPromise;
}

export async function findPostOfficesByPin(pin: string): Promise<PostalOffice[]> {
  const normalizedPin = String(pin ?? '').replace(/\D/g, '').slice(0, 6);
  if (!/^\d{6}$/.test(normalizedPin)) return [];
  const directory = await loadDirectory();
  return directory[normalizedPin] ?? [];
}
