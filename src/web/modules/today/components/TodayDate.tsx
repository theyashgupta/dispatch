interface TodayDateProps {
  date: string;
}

export function TodayDate({ date }: TodayDateProps) {
  return <p className="m-0 text-sm text-muted-foreground">{date}</p>;
}
