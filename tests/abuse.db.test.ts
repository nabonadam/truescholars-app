import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/db";
import * as schema from "@/db/schema";
import { emailKey, isDisposable, nameProblem, repeatTrial, safeFirstName, signupProblem, recordMark } from "@/server/abuse";
import { deleteAccount } from "@/server/account";

let db: DB;
const mk = async (email: string, name = "Ama Mensah") => (await (db as any).insert(schema.users).values({ email, name, roles: ["CLIENT"] }).returning())[0] as { id: string; roles: string[] };

beforeEach(async () => {
  const d = drizzle(new PGlite(), { schema });
  await migrate(d, { migrationsFolder: "./drizzle" });
  db = d as unknown as DB;
});

describe("names and addresses", () => {
  it("refuses spam names and keeps real ones", () => {
    expect(nameProblem("🔥Masadaki 15k TL bonus senin hakkin! https://t.ly/VO_sC 🔥")).toBeTruthy();
    expect(nameProblem("Win big at bet365.com")).toBeTruthy();
    expect(nameProblem("www.cheap.ru")).toBeTruthy();
    expect(nameProblem("Ama Mensah")).toBeNull();
    expect(nameProblem("Gladys Akapanga")).toBeNull();
    expect(nameProblem("Zoë O'Brien-Nkrumah")).toBeNull();
    expect(nameProblem("李明")).toBeNull();
    expect(safeFirstName("🔥Masadaki https://t.ly/x")).toBe("");
    expect(safeFirstName("Susan Mukiri")).toBe("Susan");
  });
  it("sees through Gmail dots and +tags, and spots throwaway inboxes", () => {
    expect(emailKey("J.Ohn+trial2@Gmail.com")).toBe("john@gmail.com");
    expect(emailKey("john@googlemail.com")).toBe("john@gmail.com");
    expect(emailKey("a.b+x@ucc.edu.gh")).toBe("a.b@ucc.edu.gh");
    expect(isDisposable("x@mailinator.com")).toBe(true);
    expect(isDisposable("vulmucerki@necub.com")).toBe(true);
    expect(isDisposable("me@gmail.com")).toBe(false);
  });
  it("the database works out the same inbox key", async () => {
    const u = await mk("J.Ohn+2@gmail.com");
    const [row] = await (db as any).select({ k: schema.users.emailKey }).from(schema.users).where(eq(schema.users.id, u.id));
    expect(row.k).toBe("john@gmail.com");
  });
});

describe("sign-ups", () => {
  it("refuses a disguised repeat address, throwaway inboxes and a third account on one device", async () => {
    await mk("john@gmail.com");
    expect(await signupProblem(db, "j.o.h.n+new@gmail.com", {})).toMatch(/already exists/);
    expect(await signupProblem(db, "x@yopmail.com", {})).toMatch(/Temporary/);
    const dev = { deviceId: "device-aaaaaaaaaaaaaaaa", ipHash: "ip1" };
    const a = await mk("a@ucc.edu.gh"), b = await mk("b@ucc.edu.gh");
    await recordMark(db, "signup", a.id, "a@ucc.edu.gh", dev);
    expect(await signupProblem(db, "c@ucc.edu.gh", dev)).toBeNull();
    await recordMark(db, "signup", b.id, "b@ucc.edu.gh", dev);
    expect(await signupProblem(db, "c@ucc.edu.gh", dev)).toMatch(/already have an account on this device/);
    expect(await signupProblem(db, "c@ucc.edu.gh", { deviceId: "device-bbbbbbbbbbbbbbbb", ipHash: "ip1" })).toBeNull();
  });
});

describe("free trials", () => {
  it("gives one trial per device and per inbox, even after the first account is deleted", async () => {
    const dev = { deviceId: "device-aaaaaaaaaaaaaaaa", ipHash: "ip1" };
    const first = await mk("john@gmail.com");
    expect(await repeatTrial(db, "lit", first, new Date(), dev)).toBeNull();
    const second = await mk("john.smith@gmail.com");
    expect(await repeatTrial(db, "lit", second, new Date(), dev)).toMatch(/this device/);
    await deleteAccount(db, first.id);
    const again = await mk("j.ohn+back@gmail.com");
    expect(await repeatTrial(db, "lit", again, new Date(), { deviceId: "device-cccccccccccccccc" })).toMatch(/email address/);
    const stranger = await mk("ama@ucc.edu.gh");
    expect(await repeatTrial(db, "lit", stranger, new Date(), { deviceId: "device-dddddddddddddddd", ipHash: "ip9" })).toBeNull();
  });
  it("flags a connection that keeps starting the same trial", async () => {
    for (let i = 0; i < 3; i++) {
      const u = await mk(`p${i}@ucc.edu.gh`);
      expect(await repeatTrial(db, "find", u, new Date(), { deviceId: `device-${i}xxxxxxxxxxxxxxx`, ipHash: "shared" })).toBeNull();
    }
    const fourth = await mk("p9@ucc.edu.gh");
    expect(await repeatTrial(db, "find", fourth, new Date(), { deviceId: "device-9xxxxxxxxxxxxxxx", ipHash: "shared" })).toMatch(/3 other accounts/);
  });
});
