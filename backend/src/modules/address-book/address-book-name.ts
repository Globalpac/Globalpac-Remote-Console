import { Repository } from 'typeorm';
import { AddressBook } from './entities/address-book.entity';

/** Trim only. Stored names keep the creator's capitalization. */
export function normalizeAddressBookName(name: string): string {
  return name.trim();
}

/**
 * Match an address book name ignoring case and surrounding whitespace.
 * Exact trimmed matches win over case-only matches so two legacy rows
 * that differ only by case still prefer the literal name.
 */
export async function findAddressBooksByName(
  repository: Repository<AddressBook>,
  name: string,
  scope?: { owner?: string; isPersonal?: boolean },
): Promise<AddressBook[]> {
  const normalizedName = normalizeAddressBookName(name);
  if (!normalizedName) return [];

  const query = repository
    .createQueryBuilder('addressBook')
    .where('LOWER(TRIM(addressBook.name)) = LOWER(:normalizedName)', {
      normalizedName,
    })
    .orderBy('addressBook.name', 'ASC')
    .addOrderBy('addressBook.guid', 'ASC');

  if (scope?.owner !== undefined) {
    query.andWhere('addressBook.owner = :owner', { owner: scope.owner });
  }
  if (scope?.isPersonal !== undefined) {
    query.andWhere('addressBook.isPersonal = :isPersonal', {
      isPersonal: scope.isPersonal,
    });
  }

  const matches = await query.getMany();
  const exact = matches.filter((book) => book.name?.trim() === normalizedName);
  return exact.length > 0 ? exact : matches;
}
