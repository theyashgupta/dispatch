import { z } from "zod";

const NAME = /^[A-Za-z0-9_.-]{1,100}$/;
const NUMBER = /^[1-9][0-9]{0,9}$/;

export const repoNameSchema = z
  .string("invalid pull request")
  .refine(
    (name) => NAME.test(name) && !/^\.+$/.test(name),
    "invalid pull request",
  );

export const targetSchema = z
  .object(
    {
      owner: repoNameSchema,
      repo: repoNameSchema,
      number: z
        .string("invalid pull request")
        .refine((number) => NUMBER.test(number), "invalid pull request"),
    },
    "invalid pull request",
  )
  .transform(({ owner, repo, number }) => ({
    owner,
    repo,
    number: Number(number),
  }));
