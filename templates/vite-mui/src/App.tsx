import { Container, Typography } from "@mui/material";

export default function App() {
  return (
    <Container component="main" sx={{ py: 4 }}>
      <Typography variant="h4" component="h1">
        New page
      </Typography>
      <Typography>Ask your agent to map a UI intent with ui-gateway.</Typography>
    </Container>
  );
}
