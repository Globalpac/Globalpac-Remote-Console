import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Peer } from '../../common/entities/peer.entity';
import { RbacAuthorizationService } from '../rbac/services/rbac-authorization.service';
import { UserGroup } from '../user-group/entities/user-group.entity';
import { User, UserStatus } from '../user/entities/user.entity';
import { previaGrupoTi } from './previa.constants';

export type PreviaNegada = 'grupo' | 'tfa' | 'usuario';

export class PreviaNegadaError extends ForbiddenException {
  constructor(readonly motivo: PreviaNegada) {
    super({
      ok: false,
      error: `previa_${motivo}`,
      message:
        motivo === 'grupo'
          ? 'Só o grupo da TI pode ver a prévia da tela.'
          : motivo === 'tfa'
            ? 'Ative o 2FA na sua conta para ver a prévia da tela.'
            : 'Conta inativa.',
    });
  }
}

/**
 * Quem pode pedir prévia:
 * 1. conta ativa;
 * 2. no grupo de usuários da TI (PREVIA_GRUPO_TI, padrão "TI"), inclusive o admin;
 * 3. com 2FA ativo;
 * 4. com devices.view na máquina (respeita o escopo por grupo de dispositivos).
 */
@Injectable()
export class PreviaAcessoService {
  constructor(
    @InjectRepository(User)
    private readonly users: Repository<User>,
    @InjectRepository(UserGroup)
    private readonly userGroups: Repository<UserGroup>,
    private readonly rbac: RbacAuthorizationService,
  ) {}

  /** Lança PreviaNegadaError se a conta não pode pedir prévia. */
  async exigirTi(userGuid: string): Promise<void> {
    const user = await this.users
      .createQueryBuilder('user')
      .addSelect('user.tfaSecret')
      .where('user.guid = :guid', { guid: userGuid })
      .getOne();
    if (!user || user.status !== UserStatus.ACTIVE) {
      throw new PreviaNegadaError('usuario');
    }
    if (!user.userGroupGuid) throw new PreviaNegadaError('grupo');
    const grupo = await this.userGroups.findOne({
      where: { guid: user.userGroupGuid },
    });
    if (!grupo || grupo.normalizedName !== previaGrupoTi()) {
      throw new PreviaNegadaError('grupo');
    }
    if (!user.tfaSecret) throw new PreviaNegadaError('tfa');
  }

  async podeVer(userGuid: string): Promise<boolean> {
    try {
      await this.exigirTi(userGuid);
      return true;
    } catch (error) {
      if (error instanceof PreviaNegadaError) return false;
      throw error;
    }
  }

  /** Só o acesso à máquina (devices.view, com o escopo por grupo de dispositivos). */
  async exigirAcessoMaquina(userGuid: string, uuid: string): Promise<Peer> {
    const { peer } = await this.rbac.assertDeviceAccess(
      userGuid,
      'devices.view',
      uuid,
    );
    return peer;
  }

  /** Grupo da TI + acesso à máquina. Devolve a máquina. */
  async exigirMaquina(userGuid: string, uuid: string): Promise<Peer> {
    await this.exigirTi(userGuid);
    return this.exigirAcessoMaquina(userGuid, uuid);
  }
}
