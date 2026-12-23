import { MigrationInterface, QueryRunner } from 'typeorm';

// Limite de anexos de 50 MB: no MySQL a coluna TEXT guarda no maximo 64 KB.
export class OidcProviderIconLongText1791212800000 implements MigrationInterface {
  name = 'OidcProviderIconLongText1791212800000';

  async up(queryRunner: QueryRunner): Promise<void> {
    if (queryRunner.connection.options.type !== 'mysql') return;
    if (!(await queryRunner.hasTable('oidc_providers'))) return;
    await queryRunner.query(
      'ALTER TABLE `oidc_providers` MODIFY `icon` longtext NULL',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    if (queryRunner.connection.options.type !== 'mysql') return;
    if (!(await queryRunner.hasTable('oidc_providers'))) return;
    await queryRunner.query(
      'ALTER TABLE `oidc_providers` MODIFY `icon` text NULL',
    );
  }
}
