export class Example<I, O> {
  constructor(
    readonly inputs: Readonly<I>,
    readonly labels: Readonly<O>,
  ) {}
}
