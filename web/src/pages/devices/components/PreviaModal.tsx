import {
  aguardarPrevia,
  pedirPrevia,
  previaSituacaoTexto,
} from '@/services/rustdesk-console/previa';
import type { PreviaPronta } from '@/services/rustdesk-console/previa';
import { remotoErrorMessage } from '@/services/rustdesk-console/remoto';
import { Alert, Button, Modal, Space, Spin, Tag, Typography } from 'antd';
import React, { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Prévia da tela antes de conectar (Globalpac-Remote #20).
 * A imagem fica só no estado deste componente e some ao fechar.
 */
export type PreviaModalProps = {
  open: boolean;
  device: { guid: string; id: string; alias?: string } | null;
  onClose: () => void;
};

type Estado =
  | { fase: 'parado' }
  | { fase: 'pedindo' }
  | { fase: 'pronta'; previa: PreviaPronta }
  | { fase: 'erro'; mensagem: string };

const COR: Record<PreviaPronta['situacao'], string> = {
  logado: 'green',
  ocioso: 'gold',
  bloqueado: 'default',
  sem_usuario: 'default',
};

const PreviaModal: React.FC<PreviaModalProps> = ({ open, device, onClose }) => {
  const [estado, setEstado] = useState<Estado>({ fase: 'parado' });
  const rodada = useRef(0);

  const guid = device?.guid;

  const pedir = useCallback(async () => {
    if (!guid) return;
    rodada.current += 1;
    const minha = rodada.current;
    const cancelado = () => rodada.current !== minha;
    setEstado({ fase: 'pedindo' });
    try {
      const pedido = await pedirPrevia(guid);
      const previa = await aguardarPrevia(pedido, { cancelado });
      if (cancelado()) return;
      setEstado(
        previa
          ? { fase: 'pronta', previa }
          : {
              fase: 'erro',
              mensagem:
                'A máquina não respondeu. Confira se o Globalpac Conecta está ligado e tente de novo.',
            },
      );
    } catch (error) {
      if (cancelado()) return;
      setEstado({
        fase: 'erro',
        mensagem: remotoErrorMessage(error, 'Não foi possível pedir a prévia.'),
      });
    }
  }, [guid]);

  useEffect(() => {
    if (open && guid) {
      void pedir();
    }
    return () => {
      // Fechar descarta a imagem e para a espera.
      rodada.current += 1;
      setEstado({ fase: 'parado' });
    };
  }, [open, guid, pedir]);

  const titulo = device
    ? `Prévia da tela — ${device.alias || device.id}`
    : 'Prévia da tela';

  return (
    <Modal
      open={open}
      title={titulo}
      onCancel={onClose}
      destroyOnHidden
      footer={
        <Space>
          <Button
            onClick={() => void pedir()}
            disabled={estado.fase === 'pedindo'}
          >
            Atualizar
          </Button>
          <Button type="primary" onClick={onClose}>
            Fechar
          </Button>
        </Space>
      }
    >
      {estado.fase === 'pedindo' && (
        <div style={{ textAlign: 'center', padding: 24 }}>
          <Spin />
          <Typography.Paragraph type="secondary" style={{ marginTop: 12 }}>
            Pedindo a prévia. A máquina responde em até 15 segundos.
          </Typography.Paragraph>
        </div>
      )}
      {estado.fase === 'erro' && (
        <Alert type="warning" showIcon message={estado.mensagem} />
      )}
      {estado.fase === 'pronta' && (
        <Space direction="vertical" style={{ width: '100%' }}>
          <Tag
            color={COR[estado.previa.situacao]}
            data-testid="previa-situacao"
          >
            {previaSituacaoTexto(
              estado.previa.situacao,
              estado.previa.ocioso_s,
            )}
          </Tag>
          {estado.previa.imagem ? (
            <img
              src={estado.previa.imagem}
              alt="Prévia da tela"
              style={{ width: '100%', border: '1px solid #d9d9d9' }}
            />
          ) : (
            <Typography.Paragraph type="secondary">
              {estado.previa.erro ||
                'Sem imagem: a tela está bloqueada ou ninguém está logado.'}
            </Typography.Paragraph>
          )}
          <Typography.Text type="secondary">
            A imagem não fica salva. Este pedido ficou registrado na auditoria.
          </Typography.Text>
        </Space>
      )}
    </Modal>
  );
};

export default PreviaModal;
