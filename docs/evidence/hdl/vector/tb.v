module tb;
  reg [3:0] a, b;
  wire [3:0] y;
  integer i;

  // Deliberately independent of the frontend's bit map.
`ifdef SCALAR
  lanes dut (
    .A_3(a[3]), .A_2(a[2]), .A_1(a[1]), .A_0(a[0]),
    .B_0(b[3]), .B_1(b[2]), .B_2(b[1]), .B_3(b[0]),
    .Y_4(y[3]), .Y_5(y[2]), .Y_6(y[1]), .Y_7(y[0])
  );
`else
  lanes dut (.A(a), .B(b), .Y(y));
`endif
  initial begin
    for (i = 0; i < 256; i = i + 1) begin
      {a, b} = i[7:0];
      #1;
      $display("%b %b", {a, b}, y);
    end
  end
endmodule
