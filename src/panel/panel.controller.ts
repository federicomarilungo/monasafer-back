import { Controller, Get, NotFoundException } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { Types } from 'mongoose';
import { UsuarioId } from '../auth/usuario.guard';
import { esAdminPanel } from './admins';
import { PanelService } from './panel.service';

/**
 * `GET /panel`: el panel de uso (Fede, 31/12/2026). Privado: pide login y además que la
 * cuenta sea de un admin (admins.ts); a cualquier otro le responde 404, como si no existiera.
 */
@Controller('panel')
export class PanelController {
  constructor(
    private readonly panel: PanelService,
    @InjectConnection() private readonly conexion: Connection,
  ) {}

  @Get()
  async ver(@UsuarioId() usuarioId: string) {
    const u = await this.conexion
      .db!.collection('usuarios')
      .findOne({ _id: new Types.ObjectId(usuarioId) }, { projection: { email: 1 } });
    if (!esAdminPanel(u?.email)) throw new NotFoundException();
    return this.panel.panel();
  }
}
