module shared(input logic clk, rst_n, c, output logic p, p_copy, seen, first, last);
  logic a, b, ax, ax_copy, bx, bx_copy, mix0, mix1;
  assign ax = a ^ c;
  assign ax_copy = c ^ a;
  assign bx = b ^ c;
  assign bx_copy = c ^ b;
  assign mix0 = ax & bx;
  assign mix1 = bx_copy & ax_copy;
  assign p = mix0;
  assign p_copy = mix1;
  assign seen = ax_copy;
  assign first = a;
  assign last = b;
  always_ff @(posedge clk or negedge rst_n) begin
    if (!rst_n) begin
      a <= 1'b0;
      b <= 1'b1;
    end else begin
      a <= ax_copy;
      b <= bx_copy;
    end
  end
endmodule
