import {
  Column,
  Entity,
  Index,
  PrimaryColumn,
  PrimaryGeneratedColumn,
} from "typeorm";
import type { Score } from "./stage";
import type { Command, State } from "./show";

/** An immutable score. A concession makes a new row that names its parent. */
@Entity("score_sheet")
export class ScoreSheet {
  @PrimaryColumn() id!: string;
  @Column({ type: "varchar", nullable: true }) parent!: string | null;
  @Column("simple-json") body!: Score;
  @Column("simple-json") edits!: number[][];
  @Column() author!: string;
  @Column() at!: string;
}
@Entity("show")
export class Show {
  @PrimaryColumn() id!: string;
  @Column({ type: "varchar", nullable: true }) parent!: string | null;
  @Column() score!: string;
  @Column({ default: 0 }) version!: number;
  @Column("simple-json") state!: State;
}
@Entity("decision")
@Index(["show", "version"], { unique: true })
@Index(["show", "key"], { unique: true })
export class Decision {
  @PrimaryGeneratedColumn() seq!: number;
  @Column() show!: string;
  @Column() version!: number;
  @Column() actor!: string;
  @Column() key!: string;
  @Column("simple-json") command!: Command;
  @Column("simple-json") snapshot!: State;
  @Column() score!: string;
  @Column() model!: string;
  @Column() at!: string;
}
/** Signed-out sessions, shared by every replica. */
@Entity("signed_out")
export class SignedOut {
  @PrimaryColumn() id!: string;
  @Column() until!: number;
}
