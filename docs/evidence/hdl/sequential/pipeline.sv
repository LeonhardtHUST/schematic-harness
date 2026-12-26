module pipeline(input logic clk, rst_n, en, d, output logic first, last, odd);
  logic a, b, da, db;
  always_comb begin
    da = en ? d : a;
    db = en ? a : b;
    odd = a ^ b;
  end
  assign first = a;
  assign last = b;
  always_ff @(posedge clk or negedge rst_n) begin
    if (!rst_n) begin
      a <= 1'b0;
      b <= 1'b1;
    end else begin
      b <= db;
      a <= da;
    end
  end
endmodule
